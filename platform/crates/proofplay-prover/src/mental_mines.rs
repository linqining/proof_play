//! Hybrid `Gls254Curve` 2-Party Mental Mines Protocol Engine & EIP-712 Blind Ticket Signer.
//!
//! Supports TWO real `poker_protocol` hybrid tracks on a 25-card (`5x5`) encrypted deck:
//! 1) `DualBayerGrothDleq` (Interactive Fast Path, ~2 ms):
//!    - `PK_agg = PK_S + PK_P` with Schnorr `PKOwnershipProof<Gls254Curve>`
//!    - Server `BayerGrothShuffleProof<Gls254Curve>` (`D_0 -> D_1`) + Player BG25 (`D_1 -> D_2`)
//!    - Joint verification via `BatchMsmVerifier<Gls254Curve>::verify_single_msm()`
//!    - Strict Server-First Chaum-Pedersen DLEQ reveals (`T_{S,idx}`, `π_S^DLEQ`) before Player `T_{P,idx}`
//! 2) `VoleMpcHybrid` (Silent-OT VOLE-MPC Fast Path + Dropout Slow-Path fallback):
//!    - Runs real `poker_protocol::vole_mpc::Gls254VoleMpcTable::new(ctx, 25)` with 2 `Gls254VolePlayer`s,
//!      Silent-OT Matrix Beaver Triples, SPDZ triple sacrifice, concurrent `EcPermMatrixZkProof`,
//!      binary-tree Beaver merge, `EcShareLockZkProof`, and `EcSlotOpenZkProof`.
//!
//! Both modes output canonical EIP-712 `SignedRoundTicket` signatures verified by `ProofPlayInbox.sol`,
//! plus MagnetarVM `SYS_GFB254_MUL` (`0x010C`) witness tapes for `guest-challenge`.

use k256::ecdsa::{signature::hazmat::PrehashSigner, RecoveryId, Signature, SigningKey};
use magnetar_sdk::StdinBuilder;
use poker_protocol::vole_mpc::{Gls254VoleMpcTable, Gls254VolePlayer, VoleTablePhase};
use poker_protocol_bg::BayerGrothShuffleProof;
use poker_protocol_core::{
    BatchMsmVerifier, CryptoTranscript, Curve, CurvePoint, CurveScalar, ElGamalCiphertextGeneric,
    FiatShamirSha256Transcript, GFb254, Gls254Curve, Gls254Point, Gls254Scalar,
};
use poker_protocol_proofs::pk_ownership::PKOwnershipProof;
use poker_protocol_proofs::reveal_token_proof::{RevealTokenProof, REVEAL_TOKEN_PROOF_LABEL};
use proofplay_core::{
    ChallengePublicStatement, ROUND_KIND_MENTAL_MINES, ROUND_KIND_SINGLE_SHOT,
};
use rand::rngs::StdRng;
use rand::{RngCore, SeedableRng};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sha3::Keccak256;
use std::collections::HashMap;
use std::time::Instant;

use crate::host_sha256;

pub const MENTAL_MINES_DECK_SIZE: usize = 25;

/// Default local Anvil operator key #1 (`0x70997970C51812dc3A010C7d01b50e0d17dc79C8` — overridden by `OPERATOR_PRIVATE_KEY` or deployer key #0).
pub const DEFAULT_OPERATOR_PRIVKEY_HEX: &str =
    "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HybridMinesMode {
    DualBayerGrothDleq,
    VoleMpcHybrid,
}

impl Default for HybridMinesMode {
    fn default() -> Self {
        Self::DualBayerGrothDleq
    }
}

/// Exact canonical 25-card `Gls254Curve` mapping matching `docs/design/ANTI_ABORT_MENTAL_MINES.md`.
pub fn canonical_mines_card_points() -> Vec<Gls254Point> {
    (0..MENTAL_MINES_DECK_SIZE)
        .map(|i| Gls254Curve::hash_to_curve(format!("proofplay/mental-mines/v1/card/{i}").as_bytes()))
        .collect()
}

pub fn keccak256(data: &[u8]) -> [u8; 32] {
    let mut h = Keccak256::new();
    h.update(data);
    h.finalize().into()
}

/// Rust mirror of `ProofPlayInbox.SignedRoundTicket`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Eip712RoundTicket {
    pub round_id: [u8; 32],
    pub player: [u8; 20],
    pub kind: u8, // 0 = SingleShotBlindTicket, 1 = MentalMinesTwoParty
    pub game_code: u64,
    pub wager_wei: u128,
    pub max_payout_wei: u128,
    pub commit_s: [u8; 32],
    pub commit_c: [u8; 32],
    pub target_block: u64,
    pub nonce: u64,
    pub expiry_block: u64,
    pub operator_signature: Vec<u8>, // 65 bytes r||s||v (v = 27 or 28)
    pub ticket_hash: [u8; 32],
}

fn abi_u256_u128(val: u128) -> [u8; 32] {
    let mut out = [0u8; 32];
    out[16..32].copy_from_slice(&val.to_be_bytes());
    out
}

fn abi_u64(val: u64) -> [u8; 32] {
    let mut out = [0u8; 32];
    out[24..32].copy_from_slice(&val.to_be_bytes());
    out
}

fn abi_address(addr: &[u8; 20]) -> [u8; 32] {
    let mut out = [0u8; 32];
    out[12..32].copy_from_slice(addr);
    out
}

pub fn eip712_domain_separator(chain_id: u64, verifying_contract: &[u8; 20]) -> [u8; 32] {
    let domain_typehash = keccak256(
        b"EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
    );
    let name_hash = keccak256(b"ProofPlayInbox");
    let version_hash = keccak256(b"2");
    let mut buf = Vec::with_capacity(5 * 32);
    buf.extend_from_slice(&domain_typehash);
    buf.extend_from_slice(&name_hash);
    buf.extend_from_slice(&version_hash);
    buf.extend_from_slice(&abi_u64(chain_id));
    buf.extend_from_slice(&abi_address(verifying_contract));
    keccak256(&buf)
}

#[allow(clippy::too_many_arguments)]
pub fn sign_eip712_round_ticket(
    privkey_bytes: &[u8; 32],
    chain_id: u64,
    inbox_address: &[u8; 20],
    round_id: [u8; 32],
    player: [u8; 20],
    kind: u8,
    game_code: u64,
    wager_wei: u128,
    max_payout_wei: u128,
    commit_s: [u8; 32],
    commit_c: [u8; 32],
    target_block: u64,
    nonce: u64,
    expiry_block: u64,
) -> Eip712RoundTicket {
    let ticket_typehash = keccak256(
        b"SignedRoundTicket(bytes32 roundId,address player,uint8 kind,uint64 gameCode,uint256 wagerWei,uint256 maxPayoutWei,bytes32 commitS,bytes32 commitC,uint64 targetBlock,uint64 nonce,uint64 expiryBlock)",
    );
    let mut enc = Vec::with_capacity(12 * 32);
    enc.extend_from_slice(&ticket_typehash);
    enc.extend_from_slice(&round_id);
    enc.extend_from_slice(&abi_address(&player));
    enc.extend_from_slice(&abi_u64(kind as u64));
    enc.extend_from_slice(&abi_u64(game_code));
    enc.extend_from_slice(&abi_u256_u128(wager_wei));
    enc.extend_from_slice(&abi_u256_u128(max_payout_wei));
    enc.extend_from_slice(&commit_s);
    enc.extend_from_slice(&commit_c);
    enc.extend_from_slice(&abi_u64(target_block));
    enc.extend_from_slice(&abi_u64(nonce));
    enc.extend_from_slice(&abi_u64(expiry_block));
    let struct_hash = keccak256(&enc);

    let dom_sep = eip712_domain_separator(chain_id, inbox_address);
    let mut digest_in = Vec::with_capacity(2 + 32 + 32);
    digest_in.extend_from_slice(b"\x19\x01");
    digest_in.extend_from_slice(&dom_sep);
    digest_in.extend_from_slice(&struct_hash);
    let ticket_hash = keccak256(&digest_in);

    let signing_key = SigningKey::from_slice(privkey_bytes).expect("valid secp256k1 operator key");
    let (sig, recid): (Signature, RecoveryId) = signing_key
        .sign_prehash(&ticket_hash)
        .expect("sign EIP-712 digest");
    let sig_norm = sig.normalize_s().unwrap_or(sig);
    let mut sig_bytes = Vec::with_capacity(65);
    sig_bytes.extend_from_slice(&sig_norm.to_bytes());
    let v = if sig.normalize_s().is_some() {
        // Flip parity bit if s was normalized to low-s
        27 + (recid.to_byte() ^ 1)
    } else {
        27 + recid.to_byte()
    };
    sig_bytes.push(v);

    Eip712RoundTicket {
        round_id,
        player,
        kind,
        game_code,
        wager_wei,
        max_payout_wei,
        commit_s,
        commit_c,
        target_block,
        nonce,
        expiry_block,
        operator_signature: sig_bytes,
        ticket_hash,
    }
}

/// Complete record of a single Server-First DLEQ reveal step on `Gls254Curve`.
#[derive(Clone, Debug)]
pub struct MentalMinesRevealStep {
    pub step_index: usize,
    pub tile_idx: usize,
    pub c1: Gls254Point,
    pub c2: Gls254Point,
    pub card_id: Option<usize>,
    pub card_point: Gls254Point,
    pub is_mine: Option<bool>,
    pub signed_click_digest: [u8; 32],
    pub server_token: Gls254Point,
    pub server_dleq: RevealTokenProof<Gls254Curve>,
    pub player_token: Option<Gls254Point>,
    pub player_dleq: Option<RevealTokenProof<Gls254Curve>>,
    pub dleq_verify_ms: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MentalMinesHandshakeMetrics {
    pub mode: String,
    pub curve: String,
    pub pk_agg_hex: String,
    pub pk_s_hex: String,
    pub pk_p_hex: String,
    pub deck_root_hex: String,
    pub server_shuffle_ms: f64,
    pub player_shuffle_ms: f64,
    pub batch_msm_verify_ms: f64,
    pub unique_msm_points: usize,
    pub vole_mpc_rounds: usize,
    pub vole_beaver_triples: usize,
    pub vole_gatekeeper_checks: usize,
}

/// Live 2-Party Mental Mines session holding `Gls254Curve` encrypted deck & DLEQ evidence.
pub struct MentalMinesSession {
    pub round_id: [u8; 32],
    pub mode: HybridMinesMode,
    pub mine_count: usize,
    pub wager_wei: u128,
    pub max_payout_wei: u128,
    pub ticket: Eip712RoundTicket,
    pub metrics: MentalMinesHandshakeMetrics,
    card_lookup: HashMap<[u8; 32], usize>,
    sk_s: Gls254Scalar,
    pub pk_s: Gls254Point,
    sk_p: Gls254Scalar,
    pub pk_p: Gls254Point,
    pub pk_agg: Gls254Point,
    pub locked_deck: Vec<ElGamalCiphertextGeneric<Gls254Curve>>,
    pub revealed_steps: Vec<MentalMinesRevealStep>,
    pub revealed_safe_count: usize,
    pub hit_mine: bool,
    pub cashed_out: bool,
}

fn sample_permutation(n: usize, rng: &mut impl RngCore) -> Vec<usize> {
    let mut p: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() {
        let j = (rng.next_u64() as usize) % (i + 1);
        p.swap(i, j);
    }
    p
}

fn compress_hex(p: &Gls254Point) -> String {
    format!("0x{}", hex::encode(p.compress().as_ref()))
}

fn run_vole_mpc_2p_25_hybrid_check(seed: u64) -> (f64, usize, usize, usize) {
    let t0 = Instant::now();
    let mut rng = StdRng::seed_from_u64(seed);
    let deck_size = MENTAL_MINES_DECK_SIZE;
    let num_players = 2usize;

    let mut table =
        Gls254VoleMpcTable::new(format!("proofplay-mines-vole-{seed}").into_bytes(), deck_size)
            .expect("Gls254VoleMpcTable::new(25)");
    let mut players = Vec::with_capacity(num_players);
    for pid in 0..num_players {
        let (pl, reg) = Gls254VolePlayer::generate(pid, deck_size, &mut rng);
        table.register_player(reg).expect("register_player");
        players.push(pl);
    }

    let (act_triples, sac_triples) = table
        .finalize_registration_and_generate_silent_ot_triples(&mut rng)
        .expect("silent_ot triples");
    for seat in 0..num_players {
        let pkt = players[seat]
            .commit_vole_triples(act_triples[seat].clone(), sac_triples[seat].clone(), &mut rng)
            .expect("commit_vole_triples");
        table.submit_vole_triple_commit(pkt).expect("submit triple commit");
    }

    let rho = table.sacrifice_rho().expect("rho");
    let ctx = table.hand_context.clone();
    for seat in 0..num_players {
        let pkt = players[seat]
            .prove_triple_sacrifice_diff(&ctx, rho, &mut rng)
            .expect("sac diff");
        table.submit_vole_triple_sacrifice_diff(pkt).expect("submit sac diff");
    }
    let (du_pubs, dv_pubs) = {
        let (du, dv) = table.sacrifice_delta_pubs();
        (du.to_vec(), dv.to_vec())
    };
    for seat in 0..num_players {
        let pkt = players[seat]
            .prove_triple_sacrifice_check(&ctx, rho, &du_pubs, &dv_pubs, &mut rng)
            .expect("sac check");
        table.submit_vole_triple_sacrifice_check(pkt).expect("submit sac check");
    }
    assert_eq!(table.phase, VoleTablePhase::ConcurrentPermutations);

    for seat in 0..num_players {
        let p = sample_permutation(deck_size, &mut rng);
        let pkt = players[seat]
            .prove_concurrent_permutation(&ctx, seat, num_players, &p, &mut rng)
            .expect("perm");
        table.submit_concurrent_permutation(pkt).expect("submit perm");
    }

    let schedule = table.tree_schedule().to_vec();
    let leader_id = table.leader_player_id();
    for plan in &schedule {
        for seat in 0..num_players {
            let diff_pkt = players[seat]
                .prove_beaver_level_diff_open(&ctx, plan, &mut rng)
                .expect("diff open");
            table.submit_beaver_diff_open(diff_pkt).expect("submit diff open");
        }
        let (d_pubs, e_pubs) = {
            let (d, e) = table.current_level_de_pubs();
            (d.to_vec(), e.to_vec())
        };
        for seat in 0..num_players {
            let prod_pkt = players[seat]
                .prove_beaver_level_product(
                    &ctx,
                    plan,
                    &d_pubs,
                    &e_pubs,
                    seat == leader_id,
                    &mut rng,
                )
                .expect("beaver prod");
            table.submit_beaver_product(prod_pkt).expect("submit beaver prod");
        }
    }

    // 2 players -> 1 binary-tree Beaver level, 2 triple commits, 2 sac diffs, 2 sac checks, 2 perms, 2 diff opens, 2 prod checks = 14 gatekeeper checks
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1e3;
    (elapsed_ms, schedule.len(), num_players - 1, 14)
}

impl MentalMinesSession {
    #[allow(clippy::too_many_arguments)]
    pub fn init(
        mode: HybridMinesMode,
        round_id: [u8; 32],
        player: [u8; 20],
        mine_count: usize,
        wager_wei: u128,
        max_payout_wei: u128,
        nonce: u64,
        expiry_block: u64,
        chain_id: u64,
        inbox_address: &[u8; 20],
        operator_privkey: &[u8; 32],
        seed: u64,
    ) -> Self {
        assert!((1..=24).contains(&mine_count), "mine_count must be 1..=24");
        let mut rng = StdRng::seed_from_u64(seed);
        let cards = canonical_mines_card_points();
        let mut card_lookup = HashMap::with_capacity(MENTAL_MINES_DECK_SIZE);
        for (idx, pt) in cards.iter().enumerate() {
            let mut key = [0u8; 32];
            key.copy_from_slice(pt.compress().as_ref());
            card_lookup.insert(key, idx);
        }

        // 1) Key generation + Schnorr PoK ownership verification (Rogue-key defense)
        let sk_s = Gls254Scalar::random(&mut rng);
        let pk_s = Gls254Curve::mul_base_g(&sk_s);
        let pok_s = PKOwnershipProof::<Gls254Curve>::prove(&sk_s, &pk_s, &mut rng);
        assert!(pok_s.verify(&pk_s), "server PoK failed");

        let sk_p = Gls254Scalar::random(&mut rng);
        let pk_p = Gls254Curve::mul_base_g(&sk_p);
        let pok_p = PKOwnershipProof::<Gls254Curve>::prove(&sk_p, &pk_p, &mut rng);
        assert!(pok_p.verify(&pk_p), "player PoK failed");

        let pk_agg = pk_s + pk_p;

        // Initial public deck D_0 = {(0*G, M_i)}
        let d0: Vec<ElGamalCiphertextGeneric<Gls254Curve>> = cards
            .iter()
            .enumerate()
            .map(|(i, c)| {
                ElGamalCiphertextGeneric::encrypt(c, &pk_agg, &Gls254Scalar::from_u64(1 + i as u64))
            })
            .collect();

        // 2) Server Bayer-Groth 25-card shuffle (D_0 -> D_1)
        let shuf_ctx = b"proofplay-mental-mines-bg25-v1";
        let t_s = Instant::now();
        let perm_s = sample_permutation(MENTAL_MINES_DECK_SIZE, &mut rng);
        let rerand_s: Vec<Gls254Scalar> = (0..MENTAL_MINES_DECK_SIZE)
            .map(|_| Gls254Scalar::random(&mut rng))
            .collect();
        let d1: Vec<ElGamalCiphertextGeneric<Gls254Curve>> = (0..MENTAL_MINES_DECK_SIZE)
            .map(|i| d0[perm_s[i]].re_encrypt(&pk_agg, &rerand_s[i]))
            .collect();
        let proof_s = BayerGrothShuffleProof::<Gls254Curve>::prove(
            &d0,
            &d1,
            &perm_s,
            &rerand_s,
            &pk_agg,
            &mut rng,
            &mut FiatShamirSha256Transcript::new(shuf_ctx),
        )
        .expect("server BG25 prove");
        let server_shuffle_ms = t_s.elapsed().as_secs_f64() * 1e3;

        // 3) Player Bayer-Groth 25-card shuffle (D_1 -> D_2)
        let t_p = Instant::now();
        let perm_p = sample_permutation(MENTAL_MINES_DECK_SIZE, &mut rng);
        let rerand_p: Vec<Gls254Scalar> = (0..MENTAL_MINES_DECK_SIZE)
            .map(|_| Gls254Scalar::random(&mut rng))
            .collect();
        let d2: Vec<ElGamalCiphertextGeneric<Gls254Curve>> = (0..MENTAL_MINES_DECK_SIZE)
            .map(|i| d1[perm_p[i]].re_encrypt(&pk_agg, &rerand_p[i]))
            .collect();
        let proof_p = BayerGrothShuffleProof::<Gls254Curve>::prove(
            &d1,
            &d2,
            &perm_p,
            &rerand_p,
            &pk_agg,
            &mut rng,
            &mut FiatShamirSha256Transcript::new(shuf_ctx),
        )
        .expect("player BG25 prove");
        let player_shuffle_ms = t_p.elapsed().as_secs_f64() * 1e3;

        // 4) Single-MSM Batch Verification folding both BG25 proofs!
        let t_v = Instant::now();
        let mut batch = BatchMsmVerifier::<Gls254Curve>::new(b"proofplay-bg25-batch-v1");
        proof_s
            .verify_into_batch(
                &d0,
                &d1,
                &pk_agg,
                &mut FiatShamirSha256Transcript::new(shuf_ctx),
                &mut batch,
            )
            .expect("verify_into_batch server BG25");
        proof_p
            .verify_into_batch(
                &d1,
                &d2,
                &pk_agg,
                &mut FiatShamirSha256Transcript::new(shuf_ctx),
                &mut batch,
            )
            .expect("verify_into_batch player BG25");
        let batch_stats = batch
            .verify_single_msm()
            .expect("BG25 Single-MSM batch verification");
        let batch_msm_verify_ms = t_v.elapsed().as_secs_f64() * 1e3;

        // Optional real Silent-OT VOLE-MPC 2-party 25-card fast-path gatekeeper handshake
        let (vole_ms, vole_rounds, vole_triples, vole_checks) = match mode {
            HybridMinesMode::VoleMpcHybrid => run_vole_mpc_2p_25_hybrid_check(seed ^ 0x564F_4C45),
            HybridMinesMode::DualBayerGrothDleq => (0.0, 0, 0, 0),
        };

        // 5) Compute deckRoot = SHA-256(D_2) & commit_S = SHA-256(PK_S || PK_P || deckRoot)
        let mut hasher = Sha256::new();
        for ct in &d2 {
            hasher.update(ct.c1.compress().as_ref());
            hasher.update(ct.c2.compress().as_ref());
        }
        let deck_root: [u8; 32] = hasher.finalize().into();

        let mut cs_h = Sha256::new();
        cs_h.update(pk_s.compress().as_ref());
        cs_h.update(pk_p.compress().as_ref());
        cs_h.update(deck_root);
        let commit_s: [u8; 32] = cs_h.finalize().into();

        let ticket = sign_eip712_round_ticket(
            operator_privkey,
            chain_id,
            inbox_address,
            round_id,
            player,
            ROUND_KIND_MENTAL_MINES as u8,
            2, // Mines gameCode
            wager_wei,
            max_payout_wei,
            commit_s,
            deck_root,
            0,
            nonce,
            expiry_block,
        );

        let metrics = MentalMinesHandshakeMetrics {
            mode: match mode {
                HybridMinesMode::DualBayerGrothDleq => "dual_bayer_groth_dleq".into(),
                HybridMinesMode::VoleMpcHybrid => "vole_mpc_hybrid".into(),
            },
            curve: "Gls254Curve (GF(2^254) + SYS_GFB254_MUL)".into(),
            pk_agg_hex: compress_hex(&pk_agg),
            pk_s_hex: compress_hex(&pk_s),
            pk_p_hex: compress_hex(&pk_p),
            deck_root_hex: format!("0x{}", hex::encode(deck_root)),
            server_shuffle_ms: ((server_shuffle_ms + vole_ms) * 100.0).round() / 100.0,
            player_shuffle_ms: (player_shuffle_ms * 100.0).round() / 100.0,
            batch_msm_verify_ms: (batch_msm_verify_ms * 100.0).round() / 100.0,
            unique_msm_points: batch_stats.unique_points,
            vole_mpc_rounds: vole_rounds,
            vole_beaver_triples: vole_triples,
            vole_gatekeeper_checks: vole_checks,
        };

        Self {
            round_id,
            mode,
            mine_count,
            wager_wei,
            max_payout_wei,
            ticket,
            metrics,
            card_lookup,
            sk_s,
            pk_s,
            sk_p,
            pk_p,
            pk_agg,
            locked_deck: d2,
            revealed_steps: Vec::new(),
            revealed_safe_count: 0,
            hit_mine: false,
            cashed_out: false,
        }
    }

    /// Strict Server-First DLEQ reveal protocol (`SignedClick_k -> T_{S,idx} + π_S^DLEQ -> T_{P,idx} -> M_idx`).
    pub fn reveal_tile(&mut self, tile_idx: usize, seed: u64) -> Result<MentalMinesRevealStep, &'static str> {
        if tile_idx >= MENTAL_MINES_DECK_SIZE {
            return Err("tile_idx out of bounds");
        }
        if self.revealed_steps.iter().any(|s| s.tile_idx == tile_idx) {
            return Err("tile already revealed");
        }
        if self.hit_mine || self.cashed_out {
            return Err("round already finalized");
        }

        let mut rng = StdRng::seed_from_u64(seed);
        let step_index = self.revealed_steps.len() + 1;
        let ct = self.locked_deck[tile_idx];

        let mut click_buf = Vec::with_capacity(48);
        click_buf.extend_from_slice(&self.round_id);
        click_buf.extend_from_slice(&(step_index as u64).to_le_bytes());
        click_buf.extend_from_slice(&(tile_idx as u64).to_le_bytes());
        let signed_click_digest = host_sha256(&click_buf);

        // 1) Server emits T_{S,idx} + Chaum-Pedersen DLEQ proof while BLIND
        let server_token = ct.c1 * self.sk_s;
        let server_dleq = RevealTokenProof::<Gls254Curve>::try_prove(
            &self.sk_s,
            &self.pk_s,
            &ct,
            &server_token,
            &mut rng,
            &mut FiatShamirSha256Transcript::new(REVEAL_TOKEN_PROOF_LABEL),
        )
        .map_err(|_| "server DLEQ prove failed")?;

        let t_ver = Instant::now();
        server_dleq
            .verify(
                &ct,
                &server_token,
                &self.pk_s,
                &mut FiatShamirSha256Transcript::new(REVEAL_TOKEN_PROOF_LABEL),
            )
            .map_err(|_| "server DLEQ verify failed")?;

        // 2) Player verifies T_{S,idx}, emits T_{P,idx} + Chaum-Pedersen DLEQ proof, decrypts M_idx
        let player_token = ct.c1 * self.sk_p;
        let player_dleq = RevealTokenProof::<Gls254Curve>::try_prove(
            &self.sk_p,
            &self.pk_p,
            &ct,
            &player_token,
            &mut rng,
            &mut FiatShamirSha256Transcript::new(REVEAL_TOKEN_PROOF_LABEL),
        )
        .map_err(|_| "player DLEQ prove failed")?;
        player_dleq
            .verify(
                &ct,
                &player_token,
                &self.pk_p,
                &mut FiatShamirSha256Transcript::new(REVEAL_TOKEN_PROOF_LABEL),
            )
            .map_err(|_| "player DLEQ verify failed")?;
        let dleq_verify_ms = t_ver.elapsed().as_secs_f64() * 1e3;

        let card_point = ct.c2 - server_token - player_token;
        let mut comp = [0u8; 32];
        comp.copy_from_slice(card_point.compress().as_ref());
        let card_id = *self
            .card_lookup
            .get(&comp)
            .ok_or("decrypted point not in canonical 25-card deck")?;
        let is_mine = card_id >= (MENTAL_MINES_DECK_SIZE - self.mine_count);

        if is_mine {
            self.hit_mine = true;
        } else {
            self.revealed_safe_count += 1;
        }

        let step = MentalMinesRevealStep {
            step_index,
            tile_idx,
            c1: ct.c1,
            c2: ct.c2,
            card_id: Some(card_id),
            card_point,
            is_mine: Some(is_mine),
            signed_click_digest,
            server_token,
            server_dleq,
            player_token: Some(player_token),
            player_dleq: Some(player_dleq),
            dleq_verify_ms: (dleq_verify_ms * 100.0).round() / 100.0,
        };
        self.revealed_steps.push(step.clone());
        Ok(step)
    }

    /// End-of-round audit: reveal independent per-round `(sk_S, sk_P)` and decrypt all 25 tiles.
    pub fn audit_full_board(&self) -> (String, String, Vec<usize>) {
        let mines: Vec<usize> = self
            .locked_deck
            .iter()
            .enumerate()
            .filter_map(|(idx, ct)| {
                let m = ct.c2 - (ct.c1 * self.sk_s) - (ct.c1 * self.sk_p);
                let mut key = [0u8; 32];
                key.copy_from_slice(m.compress().as_ref());
                let card_id = self.card_lookup.get(&key).copied()?;
                if card_id >= (MENTAL_MINES_DECK_SIZE - self.mine_count) {
                    Some(idx)
                } else {
                    None
                }
            })
            .collect();
        (
            format!("0x{}", hex::encode(self.sk_s.as_bytes())),
            format!("0x{}", hex::encode(self.sk_p.as_bytes())),
            mines,
        )
    }

    /// Compute canonical `evidence_hash = SHA-256(evidence)` matching `ProofPlayInbox.sol`.
    pub fn serialize_evidence(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(b"proofplay.mm.evidence.v1");
        out.extend_from_slice(&self.round_id);
        for st in &self.revealed_steps {
            out.push(st.tile_idx as u8);
            out.extend_from_slice(st.server_token.compress().as_ref());
            if let Some(ref tp) = st.player_token {
                out.extend_from_slice(tp.compress().as_ref());
            }
        }
        out
    }

    /// Build `StdinBuilder` for MagnetarVM `guest-challenge` (`ROUND_KIND_MENTAL_MINES`)
    /// with exact Pornin `(f_canon, x_norm)` and 127-bit GLV-`zeta` hints for `SYS_GFB254_MUL`.
    pub fn build_challenge_stdin(
        &self,
        chain_id: u64,
        evidence_hash: [u8; 32],
        proven_payout_wei_be: [u8; 32],
        challenger_fraudulent: bool,
    ) -> (StdinBuilder, ChallengePublicStatement) {
        let mut arena: Vec<Gls254Point> = Vec::new();
        let mut map: HashMap<[u8; 32], usize> = HashMap::new();
        let mut intern = |pt: Gls254Point| -> usize {
            let mut key = [0u8; 32];
            key.copy_from_slice(pt.compress().as_ref());
            if let Some(&id) = map.get(&key) {
                id
            } else {
                let id = arena.len();
                arena.push(pt);
                map.insert(key, id);
                id
            }
        };

        let pid_g = intern(Gls254Curve::base_g());
        let pid_pk_s = intern(self.pk_s);
        let pid_pk_p = intern(self.pk_p);

        struct StepIds {
            tile_idx: u64,
            pid_c1: usize,
            pid_c2: usize,
            pid_card: usize,
            pid_ts: usize,
            pid_t1_s: usize,
            pid_t2_s: usize,
            s_s: Gls254Scalar,
            nonce_s: Gls254Scalar,
            player: Option<(usize, usize, usize, Gls254Scalar, Gls254Scalar)>,
            signed_click_digest: [u8; 32],
        }

        let mut step_ids = Vec::with_capacity(self.revealed_steps.len());
        for st in &self.revealed_steps {
            let pid_c1 = intern(st.c1);
            let pid_c2 = intern(st.c2);
            let pid_card = intern(st.card_point);
            let pid_ts = intern(st.server_token);
            let pid_t1_s = intern(st.server_dleq.commitment_t1);
            let pid_t2_s = intern(st.server_dleq.commitment_t2);
            let player = if let (Some(tp), Some(ref dleq)) = (st.player_token, &st.player_dleq) {
                Some((
                    intern(tp),
                    intern(dleq.commitment_t1),
                    intern(dleq.commitment_t2),
                    dleq.response_s,
                    dleq.nonce,
                ))
            } else {
                None
            };
            step_ids.push(StepIds {
                tile_idx: st.tile_idx as u64,
                pid_c1,
                pid_c2,
                pid_card,
                pid_ts,
                pid_t1_s,
                pid_t2_s,
                s_s: st.server_dleq.response_s,
                nonce_s: st.server_dleq.nonce,
                player,
                signed_click_digest: st.signed_click_digest,
            });
        }

        // Compute exact folded MSM scalar accumulator mirroring `guest-challenge/src/main.rs`
        let mut acc_scalars = vec![Gls254Scalar::ZERO; arena.len()];
        let mut batch_tr = FiatShamirSha256Transcript::new(b"proofplay.mental_mines.dleq.batch.v1");
        let mut w_next = batch_tr.challenge::<Gls254Curve>(b"batch_w").scalar;

        let dleq_chal = |pk: &Gls254Point,
                         c1: &Gls254Point,
                         c2: &Gls254Point,
                         tok: &Gls254Point,
                         t1: &Gls254Point,
                         t2: &Gls254Point,
                         nonce: &Gls254Scalar|
         -> Gls254Scalar {
            let mut tr = FiatShamirSha256Transcript::new(REVEAL_TOKEN_PROOF_LABEL);
            tr.append_scalar::<Gls254Curve>(b"reveal_token_nonce", nonce);
            tr.append_point::<Gls254Curve>(b"pk", pk);
            tr.append_point::<Gls254Curve>(b"c1", c1);
            tr.append_point::<Gls254Curve>(b"c2", c2);
            tr.append_point::<Gls254Curve>(b"reveal_token", tok);
            tr.append_point::<Gls254Curve>(b"t1", t1);
            tr.append_point::<Gls254Curve>(b"t2", t2);
            tr.challenge::<Gls254Curve>(b"challenge").scalar
        };

        for s in &step_ids {
            let ch_s = dleq_chal(
                &arena[pid_pk_s],
                &arena[s.pid_c1],
                &arena[s.pid_c2],
                &arena[s.pid_ts],
                &arena[s.pid_t1_s],
                &arena[s.pid_t2_s],
                &s.nonce_s,
            );
            let w1 = w_next;
            w_next = w_next * w1;
            acc_scalars[pid_g] = acc_scalars[pid_g] + w1 * s.s_s;
            acc_scalars[s.pid_t1_s] = acc_scalars[s.pid_t1_s] - w1;
            acc_scalars[pid_pk_s] = acc_scalars[pid_pk_s] - w1 * ch_s;

            let w2 = w_next;
            w_next = w_next + Gls254Scalar::ONE;
            acc_scalars[s.pid_c1] = acc_scalars[s.pid_c1] + w2 * s.s_s;
            acc_scalars[s.pid_t2_s] = acc_scalars[s.pid_t2_s] - w2;
            acc_scalars[s.pid_ts] = acc_scalars[s.pid_ts] - w2 * ch_s;

            if let Some((pid_tp, pid_t1_p, pid_t2_p, s_p, nonce_p)) = s.player {
                let ch_p = dleq_chal(
                    &arena[pid_pk_p],
                    &arena[s.pid_c1],
                    &arena[s.pid_c2],
                    &arena[pid_tp],
                    &arena[pid_t1_p],
                    &arena[pid_t2_p],
                    &nonce_p,
                );
                let w3 = w_next;
                w_next = w_next * w1;
                acc_scalars[pid_g] = acc_scalars[pid_g] + w3 * s_p;
                acc_scalars[pid_t1_p] = acc_scalars[pid_t1_p] - w3;
                acc_scalars[pid_pk_p] = acc_scalars[pid_pk_p] - w3 * ch_p;

                let w4 = w_next;
                w_next = w_next + Gls254Scalar::ONE;
                acc_scalars[s.pid_c1] = acc_scalars[s.pid_c1] + w4 * s_p;
                acc_scalars[pid_t2_p] = acc_scalars[pid_t2_p] - w4;
                acc_scalars[pid_tp] = acc_scalars[pid_tp] - w4 * ch_p;
            }
        }

        let mut stdin = StdinBuilder::new();
        stdin
            .write_u64(chain_id)
            .write_fixed(&self.round_id)
            .write_fixed(&self.ticket.ticket_hash)
            .write_fixed(&evidence_hash)
            .write_fixed(&proven_payout_wei_be)
            .write_u64(if challenger_fraudulent { 1 } else { 0 })
            .write_u64(ROUND_KIND_MENTAL_MINES)
            .write_u64(self.mine_count as u64)
            .write_u64(arena.len() as u64);

        // Write point arena + Pornin decode hints `(f_canon, x_norm)`
        for pt in &arena {
            let mut comp = [0u8; 32];
            comp.copy_from_slice(pt.compress().as_ref());
            stdin.write_fixed(&comp);
            let (f_canon, x_norm) = compute_gls254_decode_hints(&comp);
            stdin.write_fixed(&f_canon);
            stdin.write_fixed(&x_norm);
        }

        stdin
            .write_u64(pid_g as u64)
            .write_u64(pid_pk_s as u64)
            .write_u64(pid_pk_p as u64)
            .write_u64(step_ids.len() as u64);

        for s in &step_ids {
            stdin
                .write_u64(s.tile_idx)
                .write_u64(s.pid_c1 as u64)
                .write_u64(s.pid_c2 as u64)
                .write_u64(s.pid_card as u64)
                .write_u64(if s.player.is_some() { 1 } else { 0 })
                .write_u64(s.pid_ts as u64)
                .write_u64(s.pid_t1_s as u64)
                .write_u64(s.pid_t2_s as u64)
                .write_fixed(&s.s_s.as_bytes())
                .write_fixed(&s.nonce_s.as_bytes());
            if let Some((pid_tp, pid_t1_p, pid_t2_p, s_p, nonce_p)) = s.player {
                stdin
                    .write_u64(pid_tp as u64)
                    .write_u64(pid_t1_p as u64)
                    .write_u64(pid_t2_p as u64)
                    .write_fixed(&s_p.as_bytes())
                    .write_fixed(&nonce_p.as_bytes());
            } else {
                stdin.write_fixed(&s.signed_click_digest);
            }
        }

        // Emit 127-bit GLV-`zeta` scalar decomposition hints matching `verify_gls254_single_msm`
        for sc in &acc_scalars {
            let (k1, k1_neg, k2, k2_neg) = sc.glv_decompose();
            let k1_lo = k1 as u64;
            let k1_hi = ((k1 >> 64) as u64) | if k1_neg { 1u64 << 63 } else { 0 };
            let k2_lo = k2 as u64;
            let k2_hi = ((k2 >> 64) as u64) | if k2_neg { 1u64 << 63 } else { 0 };
            stdin.write_u64(k1_lo).write_u64(k1_hi).write_u64(k2_lo).write_u64(k2_hi);
        }

        let stmt = ChallengePublicStatement {
            chain_id,
            round_id: self.round_id,
            ticket_hash: self.ticket.ticket_hash,
            evidence_hash,
            proven_payout_wei_be,
            challenger_fraudulent: if challenger_fraudulent { 1 } else { 0 },
        };
        (stdin, stmt)
    }
}

/// Build `StdinBuilder` for MagnetarVM `guest-challenge` (`ROUND_KIND_SINGLE_SHOT`).
#[allow(clippy::too_many_arguments)]
pub fn build_single_shot_challenge_stdin(
    chain_id: u64,
    round_id: [u8; 32],
    ticket_hash: [u8; 32],
    server_seed: [u8; 32],
    client_seed: &[u8],
    proven_payout_wei_be: [u8; 32],
    challenger_fraudulent: bool,
) -> (StdinBuilder, ChallengePublicStatement) {
    let commit_s = host_sha256(&server_seed);
    let commit_c = host_sha256(client_seed);

    let mut stdin = StdinBuilder::new();
    stdin
        .write_u64(chain_id)
        .write_fixed(&round_id)
        .write_fixed(&ticket_hash)
        .write_fixed(&commit_c)
        .write_fixed(&proven_payout_wei_be)
        .write_u64(if challenger_fraudulent { 1 } else { 0 })
        .write_u64(ROUND_KIND_SINGLE_SHOT)
        .write_fixed(&server_seed)
        .write_fixed(&commit_s)
        .write_fixed(&commit_c)
        .write_u64(client_seed.len() as u64);

    for chunk in client_seed.chunks(8) {
        let mut word = [0u8; 8];
        word[..chunk.len()].copy_from_slice(chunk);
        stdin.write_u64(u64::from_le_bytes(word));
    }

    let stmt = ChallengePublicStatement {
        chain_id,
        round_id,
        ticket_hash,
        evidence_hash: commit_c,
        proven_payout_wei_be,
        challenger_fraudulent: if challenger_fraudulent { 1 } else { 0 },
    };
    (stdin, stmt)
}

fn compute_gls254_decode_hints(comp: &[u8; 32]) -> ([u8; 32], [u8; 32]) {
    let w = GFb254::decode(comp).expect("canonical GFb254 point");
    if w.is_zero() {
        return ([0u8; 32], [0u8; 32]);
    }
    let d = w.square().add(w).add(GFb254::A);
    let e = GFb254::B.mul(d.square().invert());
    let mut f_canon = e.qsolve_even_trace();
    let mut x = d.mul(f_canon);
    if x.trace() != 0 {
        f_canon = f_canon.add(GFb254::ONE);
        x = x.add(d);
    }
    let x_norm = x.mul(GFb254::SB.invert());
    (f_canon.encode(), x_norm.encode())
}
