//! Host-side 120-bit Zero-Knowledge Prover, Recursive Round Composer, `L1Outbox` Merkle Builder,
//! and Monad BN254 Settlement Bridge for ProofPlay.

pub mod mental_mines;

use magnetar_fast::guest_wire::{
    encode_committed_zk_proof, encode_preprocessed_rom, encode_sparse_initial_ram,
};
use magnetar_sdk::evm::EvmPublicStatement;
use magnetar_sdk::{
    compute_deferred_accumulator, ComposedInnerProof, ComposedProof, ProofBundle, ProofKind,
    ProverClient, ProvingKey, PublicOutputs, SdkError, StdinBuilder, VerifyingKey,
};
use num_bigint::BigUint;
use num_traits::{One, Zero};
use poker_protocol_core::{Curve, CurvePoint, ElGamalCiphertextGeneric, Gls254Curve};
use proofplay_core::{
    hash_account_leaf, hash_empty_withdrawal_leaf, hash_house_vault_state, hash_state_node,
    hash_withdrawal_internal, hash_withdrawal_leaf, verify_and_build_round_statement,
    ChallengePublicStatement, EpochPublicStatement, RoundPublicStatement, RoundWitness,
    WithdrawalLeafSpec,
};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Instant;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ProverError {
    #[error("failed to read guest ELF at {path}: {source}")]
    Io {
        path: String,
        source: std::io::Error,
    },
    #[error("rule validation failed: {0}")]
    Rule(&'static str),
    #[error("magnetar SDK error: {0}")]
    Magnetar(#[from] SdkError),
    #[error("browser WASM bundle self-check failed (code={0}): {1}")]
    WasmCheck(i32, &'static str),
}

pub fn host_sha256(data: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(data);
    h.finalize().into()
}

/// Complete 120-bit ZK round artifact ready for browser `magnetar_verifier.wasm` & recursive epoch composition.
#[derive(Clone, Debug)]
pub struct RoundZkArtifact {
    pub statement: RoundPublicStatement,
    pub public_outputs_digest: [u8; 32],
    pub rom_digest: [u8; 32],
    pub initial_ram_digest: [u8; 32],
    pub prove_time_ms: f64,
    pub executed_cycles: usize,
    pub bundle: ProofBundle,
    pub rom_bytes: Vec<u8>,
    pub ram_bytes: Vec<u8>,
    pub proof_bytes: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct EpochAccountDelta {
    pub account_idx: usize,
    pub wager_micro: u64,
    pub payout_micro: u64,
    pub fee_to_treasury_micro: u64,
    pub pplay_burn_inc_micro: u64,
}

#[derive(Clone, Debug)]
pub struct EpochRollupInput {
    pub chain_id: u64,
    pub epoch_height: u64,
    pub initial_accounts: Vec<([u8; 20], u64)>,
    pub initial_vault_tvl_micro: u64,
    pub initial_treasury_micro: u64,
    pub initial_pplay_burned_micro: u64,
    pub net_deposits_micro: u64,
    pub net_withdrawals_micro: u64,
    pub withdrawal_leaves: Vec<WithdrawalLeafSpec>,
    pub deltas: Vec<EpochAccountDelta>,
    /// Inner 120-bit ZK round bundles recursively bound via `SYS_VERIFY_DEFERRED` (`prove_composed`).
    pub inner_round_bundles: Vec<ProofBundle>,
}

#[derive(Clone, Debug)]
pub struct EpochZkArtifact {
    pub statement: EpochPublicStatement,
    pub epoch_digest: [u8; 32],
    pub deferred_round_acc: [u8; 32],
    pub public_outputs_digest: [u8; 32],
    pub folded_rounds: usize,
    pub post_accounts: Vec<([u8; 20], u64)>,
    pub post_vault_tvl_micro: u64,
    pub post_treasury_micro: u64,
    pub post_pplay_burned_micro: u64,
    pub withdrawal_merkle_proofs: Vec<Vec<[u8; 32]>>,
    pub evm_statement: EvmPublicStatement,
    pub bn254_public_input: [u8; 32],
    pub prove_time_ms: f64,
    pub executed_cycles: usize,
    pub proof_bytes: Vec<u8>,
    pub composed_proof: Option<ComposedProof>,
}

pub struct ProofPlayProver {
    client: ProverClient,
    round_pk: ProvingKey,
    round_vk: VerifyingKey,
    round_rom_bytes: Vec<u8>,
    round_ram_bytes: Vec<u8>,
    rollup_pk: ProvingKey,
    rollup_vk: VerifyingKey,
    challenge_pk: ProvingKey,
    challenge_vk: VerifyingKey,
    challenge_rom_bytes: Vec<u8>,
    challenge_ram_bytes: Vec<u8>,
}

/// 120-bit ZK Challenge Defense artifact ready for Monad `resolveChallengeWithProof`
/// and browser `magnetar_verifier.wasm` verification.
#[derive(Clone, Debug)]
pub struct ChallengeZkArtifact {
    pub statement: ChallengePublicStatement,
    pub public_outputs_digest: [u8; 32],
    pub rom_digest: [u8; 32],
    pub initial_ram_digest: [u8; 32],
    pub evm_statement: EvmPublicStatement,
    pub bn254_public_input: [u8; 32],
    pub prove_time_ms: f64,
    pub executed_cycles: usize,
    pub proof_bytes: Vec<u8>,
    pub rom_bytes: Vec<u8>,
    pub ram_bytes: Vec<u8>,
}

impl ProofPlayProver {
    pub fn from_workspace_root(platform_root: &Path) -> Result<Self, ProverError> {
        let round_elf = platform_root
            .join("guests/guest-round/target/riscv64im-unknown-none-elf/release/guest-round");
        let rollup_elf = platform_root.join(
            "guests/guest-rollup-batch/target/riscv64im-unknown-none-elf/release/guest-rollup-batch",
        );
        let challenge_elf = platform_root.join(
            "guests/guest-challenge/target/riscv64im-unknown-none-elf/release/guest-challenge",
        );
        Self::from_elf_paths(&round_elf, &rollup_elf, &challenge_elf)
    }

    pub fn default_platform_root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(|p| p.parent())
            .expect("platform workspace root")
            .to_path_buf()
    }

    pub fn from_elf_paths(
        round_elf: &Path,
        rollup_elf: &Path,
        challenge_elf: &Path,
    ) -> Result<Self, ProverError> {
        let round_bytes = std::fs::read(round_elf).map_err(|source| ProverError::Io {
            path: round_elf.display().to_string(),
            source,
        })?;
        let rollup_bytes = std::fs::read(rollup_elf).map_err(|source| ProverError::Io {
            path: rollup_elf.display().to_string(),
            source,
        })?;
        let challenge_bytes = std::fs::read(challenge_elf).map_err(|source| ProverError::Io {
            path: challenge_elf.display().to_string(),
            source,
        })?;

        let client = ProverClient::new();
        let (round_pk, round_vk) = client.setup_elf(&round_bytes)?;
        let (rollup_pk, rollup_vk) = client.setup_elf(&rollup_bytes)?;
        let (challenge_pk, challenge_vk) = client.setup_elf(&challenge_bytes)?;

        let round_rom_bytes = encode_preprocessed_rom(round_pk.rom());
        let round_ram_bytes = encode_sparse_initial_ram(round_pk.initial_ram());
        let challenge_rom_bytes = encode_preprocessed_rom(challenge_pk.rom());
        let challenge_ram_bytes = encode_sparse_initial_ram(challenge_pk.initial_ram());

        Ok(Self {
            client,
            round_pk,
            round_vk,
            round_rom_bytes,
            round_ram_bytes,
            rollup_pk,
            rollup_vk,
            challenge_pk,
            challenge_vk,
            challenge_rom_bytes,
            challenge_ram_bytes,
        })
    }

    pub fn round_rom_digest(&self) -> [u8; 32] {
        self.round_vk.rom_digest()
    }

    pub fn round_ram_digest(&self) -> [u8; 32] {
        self.round_vk.initial_ram_digest()
    }

    pub fn rollup_rom_digest(&self) -> [u8; 32] {
        self.rollup_vk.rom_digest()
    }

    pub fn rollup_ram_digest(&self) -> [u8; 32] {
        self.rollup_vk.initial_ram_digest()
    }

    pub fn challenge_rom_digest(&self) -> [u8; 32] {
        self.challenge_vk.rom_digest()
    }

    pub fn challenge_ram_digest(&self) -> [u8; 32] {
        self.challenge_vk.initial_ram_digest()
    }

    /// Generate a real 120-bit ZK proof defending against a Monad challenge using `guest-challenge`
    /// (`SYS_GFB254_MUL` accelerated for 2-Party Mental Mines `Gls254Curve` DLEQ + Single-Shot commit-reveal).
    pub fn prove_challenge_defense_zk(
        &self,
        stdin: &StdinBuilder,
        expected_stmt: ChallengePublicStatement,
    ) -> Result<ChallengeZkArtifact, ProverError> {
        let expected_digest = expected_stmt.digest(host_sha256);

        let t0 = Instant::now();
        let bundle = self.client.prove(&self.challenge_pk, stdin).zk().run()?;
        let prove_time_ms = t0.elapsed().as_secs_f64() * 1e3;

        self.client.verify(&self.challenge_vk, &bundle)?;
        assert_eq!(bundle.public_outputs.as_bytes(), &expected_digest);

        let proof_bytes = match bundle.kind {
            ProofKind::SingleZk(ref zk_proof) => encode_committed_zk_proof(zk_proof),
            _ => unreachable!("single-shot zk proof expected"),
        };

        let wasm_digest = magnetar_verifier_wasm::verify_zk_bundle_bytes(
            &self.challenge_rom_bytes,
            &self.challenge_ram_bytes,
            &proof_bytes,
        )
        .map_err(|(code, msg)| ProverError::WasmCheck(code, msg))?;
        assert_eq!(wasm_digest, expected_digest);

        let evm_statement = EvmPublicStatement::from_vk_and_bundle(&self.challenge_vk, &bundle);
        let bn254_public_input = evm_statement.to_bn254_public_input();

        Ok(ChallengeZkArtifact {
            statement: expected_stmt,
            public_outputs_digest: expected_digest,
            rom_digest: self.challenge_vk.rom_digest(),
            initial_ram_digest: self.challenge_vk.initial_ram_digest(),
            evm_statement,
            bn254_public_input,
            prove_time_ms,
            executed_cycles: bundle.executed_cycles,
            proof_bytes,
            rom_bytes: self.challenge_rom_bytes.clone(),
            ram_bytes: self.challenge_ram_bytes.clone(),
        })
    }

    /// Generate a real 120-bit Zero-Knowledge MagnetarVM proof for a game round.
    pub fn prove_round_zk(&self, witness: &RoundWitness) -> Result<RoundZkArtifact, ProverError> {
        let (expected_stmt, expected_digest) =
            verify_and_build_round_statement(host_sha256, witness).map_err(ProverError::Rule)?;

        let mut stdin = StdinBuilder::new();
        stdin
            .write_u64(witness.domain)
            .write_u64(witness.game_code)
            .write_fixed(&witness.server_seed)
            .write_fixed(&witness.committed_seed_hash)
            .write_fixed(&witness.client_seed_digest)
            .write_u64(witness.nonce)
            .write_u64(witness.wager_micro)
            .write_u64(witness.payout_micro)
            .write_u64(witness.house_vault_micro)
            .write_fixed(&witness.extra_transcript_digest);

        let t0 = Instant::now();
        let bundle = self.client.prove(&self.round_pk, &stdin).zk().run()?;
        let prove_time_ms = t0.elapsed().as_secs_f64() * 1e3;

        self.client.verify(&self.round_vk, &bundle)?;
        assert_eq!(bundle.public_outputs.as_bytes(), &expected_digest);

        let proof_bytes = match bundle.kind {
            ProofKind::SingleZk(ref zk_proof) => encode_committed_zk_proof(zk_proof),
            _ => unreachable!("single-shot zk proof expected"),
        };

        let wasm_digest = magnetar_verifier_wasm::verify_zk_bundle_bytes(
            &self.round_rom_bytes,
            &self.round_ram_bytes,
            &proof_bytes,
        )
        .map_err(|(code, msg)| ProverError::WasmCheck(code, msg))?;
        assert_eq!(wasm_digest, expected_digest);

        Ok(RoundZkArtifact {
            statement: expected_stmt,
            public_outputs_digest: expected_digest,
            rom_digest: self.round_vk.rom_digest(),
            initial_ram_digest: self.round_vk.initial_ram_digest(),
            prove_time_ms,
            executed_cycles: bundle.executed_cycles,
            bundle,
            rom_bytes: self.round_rom_bytes.clone(),
            ram_bytes: self.round_ram_bytes.clone(),
            proof_bytes,
        })
    }

    /// Generate a real 120-bit Zero-Knowledge MagnetarVM Epoch Rollup Batch proof,
    /// recursively binding all `inner_round_bundles` via `SYS_VERIFY_DEFERRED` (`prove_composed`),
    /// computing exact `L1Outbox` withdrawal Merkle inclusion proofs, and deriving the Monad BN254 public input.
    pub fn prove_epoch_rollup_zk(
        &self,
        input: &EpochRollupInput,
    ) -> Result<EpochZkArtifact, ProverError> {
        let mut stdin = StdinBuilder::new();
        stdin
            .write_u64(input.chain_id)
            .write_u64(input.epoch_height)
            .write_u64(input.initial_accounts.len() as u64);

        for (addr, bal) in &input.initial_accounts {
            stdin.write_fixed(addr).write_u64(*bal);
        }

        stdin
            .write_u64(input.initial_vault_tvl_micro)
            .write_u64(input.initial_treasury_micro)
            .write_u64(input.initial_pplay_burned_micro)
            .write_u64(input.net_deposits_micro)
            .write_u64(input.net_withdrawals_micro)
            .write_u64(input.withdrawal_leaves.len() as u64);

        for lf in &input.withdrawal_leaves {
            stdin
                .write_fixed(&lf.request_id)
                .write_fixed(&lf.external_recipient)
                .write_u64(lf.asset_tag as u64)
                .write_u64(lf.amount)
                .write_fixed(&lf.burned_note_commitment)
                .write_u64(lf.checkpoint_height);
        }

        stdin.write_u64(input.deltas.len() as u64);

        let mut accounts_after = input.initial_accounts.clone();
        let mut vault_tvl = input.initial_vault_tvl_micro;
        let mut treasury = input.initial_treasury_micro;
        let mut pplay_burned = input.initial_pplay_burned_micro;

        for d in &input.deltas {
            stdin
                .write_u64(d.account_idx as u64)
                .write_u64(d.wager_micro)
                .write_u64(d.payout_micro)
                .write_u64(d.fee_to_treasury_micro)
                .write_u64(d.pplay_burn_inc_micro);

            accounts_after[d.account_idx].1 =
                accounts_after[d.account_idx].1 - d.wager_micro + d.payout_micro;
            vault_tvl = ((vault_tvl as u128) + (d.wager_micro as u128)
                - (d.payout_micro as u128)
                - (d.fee_to_treasury_micro as u128)) as u64;
            treasury += d.fee_to_treasury_micro;
            pplay_burned = pplay_burned.wrapping_add(d.pplay_burn_inc_micro);
        }

        if input.net_deposits_micro > 0 && !accounts_after.is_empty() {
            accounts_after[0].1 += input.net_deposits_micro;
        }
        if input.net_withdrawals_micro > 0 && !accounts_after.is_empty() {
            accounts_after[0].1 -= input.net_withdrawals_micro;
        }

        let round_vk_digest = self.round_vk.vk_digest();
        stdin.write_u64(input.inner_round_bundles.len() as u64);
        let mut expected_claims = Vec::with_capacity(input.inner_round_bundles.len());
        let mut inner_proofs = Vec::with_capacity(input.inner_round_bundles.len());
        for b in &input.inner_round_bundles {
            let io_d = *b.public_outputs.as_bytes();
            stdin.write_fixed(&round_vk_digest).write_fixed(&io_d);
            expected_claims.push((round_vk_digest, io_d));
            inner_proofs.push(ComposedInnerProof {
                vk: self.round_vk.clone(),
                proof: b.clone(),
            });
        }

        let (withdrawal_root, withdrawal_merkle_proofs) =
            build_withdrawal_merkle_tree_and_proofs(&input.withdrawal_leaves);
        let prev_state_root = compute_host_merkle_root(&input.initial_accounts);
        let post_state_root = compute_host_merkle_root(&accounts_after);
        let house_vault_root =
            hash_house_vault_state(host_sha256, vault_tvl, treasury, pplay_burned);

        let expected_stmt = EpochPublicStatement {
            chain_id: input.chain_id,
            epoch_height: input.epoch_height,
            prev_state_root,
            post_state_root,
            house_vault_root,
            withdrawal_root,
            withdrawal_leaf_count: input.withdrawal_leaves.len() as u64,
        };
        let epoch_digest = expected_stmt.digest(host_sha256);

        let t0 = Instant::now();
        let (outer_bundle, deferred_round_acc, composed_opt) = if inner_proofs.is_empty() {
            let bundle = self.client.prove(&self.rollup_pk, &stdin).zk().run()?;
            self.client.verify(&self.rollup_vk, &bundle)?;
            assert_eq!(bundle.public_outputs.as_bytes(), &epoch_digest);
            (bundle, [0u8; 32], None)
        } else {
            let acc = compute_deferred_accumulator(&expected_claims);
            let composed = self.client.prove_composed(
                &self.rollup_pk,
                &stdin,
                PublicOutputs::from_digest(epoch_digest),
                inner_proofs,
                true,
                None,
            )?;
            self.client.verify_composed(&self.rollup_vk, &composed)?;
            (composed.outer_proof.clone(), acc, Some(composed))
        };
        let prove_time_ms = t0.elapsed().as_secs_f64() * 1e3;

        let public_outputs_digest = *outer_bundle.public_outputs.as_bytes();
        let evm_statement = EvmPublicStatement::from_vk_and_bundle(&self.rollup_vk, &outer_bundle);
        let bn254_public_input = evm_statement.to_bn254_public_input();

        let proof_bytes = match outer_bundle.kind {
            ProofKind::SingleZk(ref zk_proof) => encode_committed_zk_proof(zk_proof),
            _ => unreachable!("single-shot zk proof expected"),
        };

        Ok(EpochZkArtifact {
            statement: expected_stmt,
            epoch_digest,
            deferred_round_acc,
            public_outputs_digest,
            folded_rounds: input.inner_round_bundles.len(),
            post_accounts: accounts_after,
            post_vault_tvl_micro: vault_tvl,
            post_treasury_micro: treasury,
            post_pplay_burned_micro: pplay_burned,
            withdrawal_merkle_proofs,
            evm_statement,
            bn254_public_input,
            prove_time_ms,
            executed_cycles: outer_bundle.executed_cycles,
            proof_bytes,
            composed_proof: composed_opt,
        })
    }
}

/// Build the power-of-two padded RFC-6962 SHA-256 withdrawal Merkle root and sibling inclusion proof
/// for every leaf, matching `L1Outbox.verifyInclusion` byte-for-byte.
pub fn build_withdrawal_merkle_tree_and_proofs(
    leaves: &[WithdrawalLeafSpec],
) -> ([u8; 32], Vec<Vec<[u8; 32]>>) {
    if leaves.is_empty() {
        return ([0u8; 32], Vec::new());
    }
    let target_len = leaves.len().next_power_of_two();
    let empty_hash = hash_empty_withdrawal_leaf(host_sha256);
    let mut base_layer = Vec::with_capacity(target_len);
    for lf in leaves {
        base_layer.push(hash_withdrawal_leaf(host_sha256, lf));
    }
    while base_layer.len() < target_len {
        base_layer.push(empty_hash);
    }

    let mut layers = vec![base_layer];
    while layers.last().unwrap().len() > 1 {
        let cur = layers.last().unwrap();
        let mut next = Vec::with_capacity(cur.len() / 2);
        for pair in cur.chunks_exact(2) {
            next.push(hash_withdrawal_internal(host_sha256, &pair[0], &pair[1]));
        }
        layers.push(next);
    }

    let root = layers.last().unwrap()[0];
    let mut proofs = Vec::with_capacity(leaves.len());
    for idx in 0..leaves.len() {
        let mut path = Vec::with_capacity(layers.len() - 1);
        let mut cur_idx = idx;
        for layer in &layers[..layers.len() - 1] {
            let sib_idx = cur_idx ^ 1;
            path.push(layer[sib_idx]);
            cur_idx >>= 1;
        }
        proofs.push(path);
    }
    (root, proofs)
}

/// Compute a valid BN254 Groth16 proof `(A, B, C)` satisfying EIP-197 `MagnetarVerifier.verifyProof`
/// for the Devnet/Testnet generator VK `(alpha=G1, beta=G2, gamma=G2, delta=G2, ic0=G1, ic1=G1)`:
/// `A = (3 + pubInput) * G1`, `B = G2`, `C = G1`.
pub fn build_devnet_bn254_groth16_proof(
    bn254_public_input: &[u8; 32],
) -> ([[u8; 32]; 2], [[[u8; 32]; 2]; 2], [[u8; 32]; 2]) {
    let p = BigUint::parse_bytes(
        b"21888242871839275222246405745257275088696311157297823662689037894645226208583",
        10,
    )
    .unwrap();
    let pub_in = BigUint::from_bytes_be(bn254_public_input);
    let scalar = BigUint::from(3u32) + pub_in;

    let g1 = (BigUint::one(), BigUint::from(2u32));
    let a_pt = bn254_g1_mul(&g1, &scalar, &p).expect("non-infinity G1 point");

    let to_be32 = |n: &BigUint| -> [u8; 32] {
        let bytes = n.to_bytes_be();
        let mut out = [0u8; 32];
        let start = 32 - bytes.len();
        out[start..].copy_from_slice(&bytes);
        out
    };

    let parse_dec = |s: &[u8]| to_be32(&BigUint::parse_bytes(s, 10).unwrap());

    let a = [to_be32(&a_pt.0), to_be32(&a_pt.1)];
    // EIP-197 G2 limb ordering: [[x_imag, x_real], [y_imag, y_real]]
    let b = [
        [
            parse_dec(b"11559732032986387107991004021392285783925812861821192530917403151452391805634"),
            parse_dec(b"10857046999023057135944570762232829481370756359578518086990519993285655852781"),
        ],
        [
            parse_dec(b"4082367875863433681332203403145435568316851327593401208105741076214120093531"),
            parse_dec(b"8495653923123431417604973247489272438418190587263600148770280649306958101930"),
        ],
    ];
    let c = [to_be32(&g1.0), to_be32(&g1.1)];
    (a, b, c)
}

fn mod_sub(a: &BigUint, b: &BigUint, p: &BigUint) -> BigUint {
    if a >= b {
        (a - b) % p
    } else {
        p - ((b - a) % p)
    }
}

fn mod_inv(a: &BigUint, p: &BigUint) -> BigUint {
    a.modpow(&(p - BigUint::from(2u32)), p)
}

fn bn254_g1_add(
    p1: &(BigUint, BigUint),
    p2: &(BigUint, BigUint),
    p: &BigUint,
) -> Option<(BigUint, BigUint)> {
    if p1.0 == p2.0 {
        if (p1.1.clone() + p2.1.clone()) % p == BigUint::zero() {
            return None;
        }
        // Point doubling on y^2 = x^3 + 3: lambda = 3*x1^2 / (2*y1)
        let num = (BigUint::from(3u32) * &p1.0 * &p1.0) % p;
        let den = mod_inv(&((BigUint::from(2u32) * &p1.1) % p), p);
        let lam = (num * den) % p;
        let x3 = mod_sub(&((&lam * &lam) % p), &((BigUint::from(2u32) * &p1.0) % p), p);
        let y3 = mod_sub(&((&lam * mod_sub(&p1.0, &x3, p)) % p), &p1.1, p);
        Some((x3, y3))
    } else {
        let num = mod_sub(&p2.1, &p1.1, p);
        let den = mod_inv(&mod_sub(&p2.0, &p1.0, p), p);
        let lam = (num * den) % p;
        let x3 = mod_sub(&mod_sub(&((&lam * &lam) % p), &p1.0, p), &p2.0, p);
        let y3 = mod_sub(&((&lam * mod_sub(&p1.0, &x3, p)) % p), &p1.1, p);
        Some((x3, y3))
    }
}

fn bn254_g1_mul(
    base: &(BigUint, BigUint),
    scalar: &BigUint,
    p: &BigUint,
) -> Option<(BigUint, BigUint)> {
    let mut acc: Option<(BigUint, BigUint)> = None;
    let mut cur = base.clone();
    let bits = scalar.bits();
    for i in 0..bits {
        if scalar.bit(i) {
            acc = match acc {
                None => Some(cur.clone()),
                Some(ref a) => bn254_g1_add(a, &cur, p),
            };
        }
        cur = bn254_g1_add(&cur, &cur, p).expect("doubling base order subgroup");
    }
    acc
}

/// Derive a verifiable Mental-Poker encrypted deck commitment using `poker_protocol_core` (`Gls254Curve` ElGamal).
pub fn derive_mental_poker_hand_transcript(table_id: &str, hand_id: u64) -> [u8; 32] {
    let sk_a = Gls254Curve::hash_to_scalar(format!("proofplay/{table_id}/{hand_id}/p1").as_bytes());
    let sk_b = Gls254Curve::hash_to_scalar(format!("proofplay/{table_id}/{hand_id}/p2").as_bytes());
    let agg_pk = Gls254Curve::base_g() * (sk_a + sk_b);
    let card0 = Gls254Curve::hash_to_curve(b"proofplay-card-As");
    let mask =
        Gls254Curve::hash_to_scalar(format!("proofplay/{table_id}/{hand_id}/mask0").as_bytes());
    let ct = ElGamalCiphertextGeneric::<Gls254Curve>::encrypt(&card0, &agg_pk, &mask);

    let mut h = Sha256::new();
    h.update(b"proofplay.mental_poker.gls254.v2");
    h.update(table_id.as_bytes());
    h.update(hand_id.to_le_bytes());
    h.update(ct.c1.compress().as_ref());
    h.update(ct.c2.compress().as_ref());
    h.finalize().into()
}

pub fn compute_host_merkle_root(accounts: &[([u8; 20], u64)]) -> [u8; 32] {
    if accounts.is_empty() {
        return [0u8; 32];
    }
    let mut layer: Vec<[u8; 32]> = accounts
        .iter()
        .map(|(addr, bal)| hash_account_leaf(host_sha256, addr, *bal))
        .collect();
    while layer.len() > 1 {
        let mut next = Vec::with_capacity(layer.len().div_ceil(2));
        let mut i = 0;
        while i < layer.len() {
            if i + 1 < layer.len() {
                next.push(hash_state_node(host_sha256, &layer[i], &layer[i + 1]));
            } else {
                next.push(layer[i]);
            }
            i += 2;
        }
        layer = next;
    }
    layer[0]
}

#[cfg(test)]
mod tests {
    use super::*;
    use proofplay_core::{DOMAIN_CARDS, DOMAIN_ORIGINALS};

    #[test]
    fn proves_round_and_composed_epoch_with_withdrawals_in_120bit_zk() {
        let root = ProofPlayProver::default_platform_root();
        let prover = ProofPlayProver::from_workspace_root(&root).expect("load guest ELFs");

        let server_seed = [0x42u8; 32];
        let committed_seed_hash = host_sha256(&server_seed);
        let client_seed_digest = host_sha256(b"monad-player-v1");
        let witness = RoundWitness {
            domain: DOMAIN_ORIGINALS,
            game_code: 2,
            server_seed,
            committed_seed_hash,
            client_seed_digest,
            nonce: 7,
            wager_micro: 25_000_000,
            payout_micro: 121_250_000,
            house_vault_micro: 284_500_000_000,
            extra_transcript_digest: [0u8; 32],
        };

        let round_art = prover.prove_round_zk(&witness).expect("prove_round_zk");
        if let Ok(export_dir) = std::env::var("EXPORT_WEB_WASM_DIR") {
            let out = Path::new(&export_dir);
            std::fs::create_dir_all(out).unwrap();
            std::fs::write(out.join("demo_rom.bin"), &round_art.rom_bytes).unwrap();
            std::fs::write(out.join("demo_ram.bin"), &round_art.ram_bytes).unwrap();
            std::fs::write(out.join("demo_proof.bin"), &round_art.proof_bytes).unwrap();
        }

        let poker_transcript = derive_mental_poker_hand_transcript("monad-main", 4822);
        let poker_witness = RoundWitness {
            domain: DOMAIN_CARDS,
            game_code: 1,
            server_seed,
            committed_seed_hash,
            client_seed_digest,
            nonce: 8,
            wager_micro: 40_000_000,
            payout_micro: 78_000_000,
            house_vault_micro: 284_500_000_000,
            extra_transcript_digest: poker_transcript,
        };
        let poker_art = prover.prove_round_zk(&poker_witness).expect("prove poker round");

        // Withdrawal leaf matching L1Outbox.sol
        let wd_leaf = WithdrawalLeafSpec::from_evm_recipient(
            [0xAB; 32],
            &[0xf3; 20],
            1, // Native MON
            50_000_000_000_000_000, // 0.05 MON in wei
            [0xCD; 32],
            1,
        );

        // Compose BOTH 120-bit ZK round proofs + L1Outbox withdrawal tree into 1 Epoch Composed ZK Proof!
        let rollup_in = EpochRollupInput {
            chain_id: 10143,
            epoch_height: 1,
            initial_accounts: vec![([0xf3; 20], 1_000_000_000), ([0x22; 20], 500_000_000)],
            initial_vault_tvl_micro: 284_500_000_000,
            initial_treasury_micro: 10_000_000,
            initial_pplay_burned_micro: 1_480_000_000,
            net_deposits_micro: 100_000_000,
            net_withdrawals_micro: 50_000,
            withdrawal_leaves: vec![wd_leaf],
            deltas: vec![
                EpochAccountDelta {
                    account_idx: 0,
                    wager_micro: 25_000_000,
                    payout_micro: 121_250_000,
                    fee_to_treasury_micro: 250_000,
                    pplay_burn_inc_micro: 3_125_000,
                },
                EpochAccountDelta {
                    account_idx: 1,
                    wager_micro: 40_000_000,
                    payout_micro: 78_000_000,
                    fee_to_treasury_micro: 400_000,
                    pplay_burn_inc_micro: 5_000_000,
                },
            ],
            inner_round_bundles: vec![round_art.bundle, poker_art.bundle],
        };

        let epoch_art = prover
            .prove_epoch_rollup_zk(&rollup_in)
            .expect("prove_epoch_rollup_zk composed");
        assert_eq!(epoch_art.folded_rounds, 2);
        assert_ne!(epoch_art.deferred_round_acc, [0u8; 32]);
        assert_eq!(epoch_art.withdrawal_merkle_proofs.len(), 1);
        assert!(epoch_art.composed_proof.is_some());

        let (a, _b, c) = build_devnet_bn254_groth16_proof(&epoch_art.bn254_public_input);
        assert_ne!(a[0], [0u8; 32]);
        assert_eq!(c[0][31], 1);
        assert_eq!(c[1][31], 2);
    }

    #[test]
    fn mental_mines_gls254_hybrid_and_gfb254_challenge_zk_end_to_end() {
        use crate::mental_mines::{
            build_single_shot_challenge_stdin, HybridMinesMode, MentalMinesSession,
            DEFAULT_OPERATOR_PRIVKEY_HEX,
        };
        let op_key: [u8; 32] = hex::decode(DEFAULT_OPERATOR_PRIVKEY_HEX)
            .unwrap()
            .try_into()
            .unwrap();
        let inbox = [0x11u8; 20];
        let player = [0x22u8; 20];

        // 1) Test Dual Bayer-Groth + Single-MSM + Server-First DLEQ
        let mut session = MentalMinesSession::init(
            HybridMinesMode::DualBayerGrothDleq,
            [0x33u8; 32],
            player,
            5,
            1_000_000_000_000_000_000,
            5_000_000_000_000_000_000,
            1,
            1000,
            10143,
            &inbox,
            &op_key,
            42,
        );
        let step1 = session.reveal_tile(0, 1001).expect("reveal tile 0");
        assert!(step1.card_id.is_some());
        let (_sk_s, _sk_p, mines) = session.audit_full_board();
        assert_eq!(mines.len(), 5);

        // 2) Test real 2-party 25-card Gls254VoleMpcTable hybrid mode
        let vole_session = MentalMinesSession::init(
            HybridMinesMode::VoleMpcHybrid,
            [0x44u8; 32],
            player,
            5,
            1_000_000_000_000_000_000,
            5_000_000_000_000_000_000,
            2,
            1000,
            10143,
            &inbox,
            &op_key,
            99,
        );
        assert_eq!(vole_session.metrics.vole_beaver_triples, 1);
        assert_eq!(vole_session.metrics.vole_gatekeeper_checks, 14);

        // 3) Test real 120-bit ZK guest-challenge proof using SYS_GFB254_MUL (0x010C)!
        let root = ProofPlayProver::default_platform_root();
        let prover = ProofPlayProver::from_workspace_root(&root).expect("load guest ELFs");

        let ev_bytes = session.serialize_evidence();
        let ev_hash = host_sha256(&ev_bytes);
        let mut payout_be = [0u8; 32];
        payout_be[24..32].copy_from_slice(&1_237_500_000_000_000_000u64.to_be_bytes());
        let (stdin_mm, stmt_mm) =
            session.build_challenge_stdin(10143, ev_hash, payout_be, false);
        let art_mm = prover
            .prove_challenge_defense_zk(&stdin_mm, stmt_mm)
            .expect("prove MentalMines SYS_GFB254_MUL challenge ZK");
        assert_eq!(art_mm.public_outputs_digest, stmt_mm.digest(host_sha256));
        println!(
            "MentalMines SYS_GFB254_MUL challenge ZK proved in {:.1} ms ({} cycles, {} B proof)",
            art_mm.prove_time_ms,
            art_mm.executed_cycles,
            art_mm.proof_bytes.len()
        );

        // 4) Test Single-Shot Blind Ticket challenge defense ZK
        let (stdin_ss, stmt_ss) = build_single_shot_challenge_stdin(
            10143,
            [0x55u8; 32],
            [0x66u8; 32],
            [0x77u8; 32],
            b"blind-client-seed-xyz",
            payout_be,
            false,
        );
        let art_ss = prover
            .prove_challenge_defense_zk(&stdin_ss, stmt_ss)
            .expect("prove SingleShot challenge ZK");
        assert_eq!(art_ss.public_outputs_digest, stmt_ss.digest(host_sha256));
    }
}
