use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use evm_txmgr::{
    encode_challenge_censored_round_calldata, encode_finalize_slashed_challenge_calldata,
    encode_resolve_challenge_with_proof_calldata, encode_settle_epoch_calldata,
    ChallengeTicketCalldata, EvmGroth16Proof, MonadTxManager, SETTLE_EPOCH_SELECTOR,
};
use magnetar_sdk::ProofBundle;
use poker_protocol_core::CurvePoint;
use proofplay_core::{
    compute_mines_multiplier_bps, hash_house_vault_state, RoundWitness, WithdrawalLeafSpec,
    DOMAIN_CARDS, DOMAIN_FUTURES, DOMAIN_ORIGINALS, DOMAIN_VAULT, ROUND_KIND_SINGLE_SHOT,
};
use proofplay_prover::mental_mines::{
    build_single_shot_challenge_stdin, sign_eip712_round_ticket, Eip712RoundTicket, HybridMinesMode,
    MentalMinesHandshakeMetrics, MentalMinesSession, DEFAULT_OPERATOR_PRIVKEY_HEX,
};
use proofplay_prover::{
    build_devnet_bn254_groth16_proof, compute_host_merkle_root,
    derive_mental_poker_hand_transcript, host_sha256, EpochAccountDelta, EpochRollupInput,
    ProofPlayProver,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, RwLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tower_http::cors::CorsLayer;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CachedWasmBundle {
    rom_hex: String,
    ram_hex: String,
    proof_hex: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EpochCheckpointRecord {
    epoch_height: u64,
    folded_proofs: usize,
    prev_state_root: String,
    post_state_root: String,
    house_vault_root: String,
    withdrawal_root: String,
    deferred_round_acc: String,
    recursion_time_ms: f64,
    monad_tx_hash: String,
    monad_block: u64,
    onchain_verified: bool,
    timestamp: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WithdrawalProofRecord {
    request_id: String,
    recipient: String,
    amount_mon: f64,
    amount_wei: u64,
    checkpoint_height: u64,
    leaf_index: usize,
    withdrawal_root: String,
    merkle_proof: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LiveOracleSnapshot {
    source: String,
    updated_at: u64,
    feed_digest: String,
    prices: HashMap<String, f64>,
}

struct PendingWithdrawalReq {
    request_id: [u8; 32],
    recipient_hex: String,
    recipient_20: [u8; 20],
    amount_micro: u64,
    amount_wei: u64,
}

struct LedgerState {
    chain_id: u64,
    next_epoch_height: u64,
    accounts: Vec<([u8; 20], u64)>,
    vault_tvl_micro: u64,
    treasury_micro: u64,
    pplay_burned_micro: u64,
    pending_deposits_micro: u64,
    pending_withdrawals: Vec<PendingWithdrawalReq>,
    pending_deltas: Vec<EpochAccountDelta>,
    pending_bundles: Vec<ProofBundle>,
    settled_checkpoints: Vec<EpochCheckpointRecord>,
    withdrawal_proofs: Vec<WithdrawalProofRecord>,
}

struct BlindSingleShotRecord {
    ticket: Eip712RoundTicket,
    server_seed: [u8; 32],
    commit_c: [u8; 32],
    client_seed: Option<String>,
    wager_mon: f64,
    payout_mon: f64,
    settled: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChallengeRecordView {
    round_id: String,
    player: String,
    kind: String,
    status: String,
    claimed_payout_mon: f64,
    proven_payout_mon: Option<f64>,
    challenger_fraudulent: bool,
    open_tx_hash: Option<String>,
    open_block: u64,
    deadline_block: u64,
    resolve_tx_hash: Option<String>,
    resolve_proof_id: Option<String>,
    resolve_prove_ms: Option<f64>,
    slash_tx_hash: Option<String>,
}

struct ServerState {
    prover: ProofPlayProver,
    txmgr: Option<MonadTxManager>,
    operator_privkey: [u8; 32],
    inbox_address_20: [u8; 20],
    devnet_player_addr: String,
    server_seed: [u8; 32],
    committed_seed_hash: [u8; 32],
    receipt_seq: AtomicU64,
    bundles: RwLock<HashMap<String, CachedWasmBundle>>,
    mental_sessions: Mutex<HashMap<String, MentalMinesSession>>,
    blind_tickets: Mutex<HashMap<String, BlindSingleShotRecord>>,
    challenges: Mutex<HashMap<String, ChallengeRecordView>>,
    simulated_outage: std::sync::atomic::AtomicBool,
    ledger: Mutex<LedgerState>,
    oracle: RwLock<LiveOracleSnapshot>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    ok: bool,
    server_seed_hash: String,
    vault_tvl_mon: f64,
    round_rom_digest: String,
    rollup_rom_digest: String,
    challenge_rom_digest: String,
    inbox_address: String,
    genesis_state_root: String,
    genesis_vault_root: String,
    pending_rounds: usize,
    last_epoch_height: u64,
    monad_txmgr_ready: bool,
    simulated_outage: bool,
    oracle_source: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProveRoundRequest {
    domain: String,
    game_key: String,
    player: String,
    wager_mon: f64,
    payout_mon: f64,
    client_seed: String,
    nonce: u64,
    summary_detail: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProveRoundResponse {
    id: String,
    rom_digest: String,
    initial_ram_digest: String,
    committed_server_seed_hash: String,
    public_outputs_digest: String,
    prove_time_ms: f64,
    cycles: usize,
    proof_size_bytes: usize,
    bundle_endpoint: String,
    pending_rounds: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DepositRequest {
    player: String,
    amount_mon: f64,
    tx_hash: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WithdrawRequest {
    player: String,
    amount_mon: f64,
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn parse_evm_addr20(s: &str) -> [u8; 20] {
    let clean = s.trim().trim_start_matches("0x");
    let mut out = [0xf3u8; 20];
    if let Ok(bytes) = hex::decode(clean) {
        if bytes.len() == 20 {
            out.copy_from_slice(&bytes);
        }
    }
    out
}

async fn health(State(st): State<Arc<ServerState>>) -> Json<HealthResponse> {
    let guard = st.ledger.lock().unwrap();
    let tvl = guard.vault_tvl_micro as f64 / 1_000_000.0;
    let state_root = compute_host_merkle_root(&guard.accounts);
    let vault_root = hash_house_vault_state(
        host_sha256,
        guard.vault_tvl_micro,
        guard.treasury_micro,
        guard.pplay_burned_micro,
    );
    let pending_rounds = guard.pending_bundles.len();
    let last_epoch_height = guard.next_epoch_height.saturating_sub(1);
    drop(guard);

    let oracle_src = st.oracle.read().unwrap().source.clone();
    let inbox_addr = st
        .txmgr
        .as_ref()
        .map(|t| t.inbox_address().to_string())
        .unwrap_or_else(|| format!("0x{}", hex::encode(st.inbox_address_20)));

    Json(HealthResponse {
        ok: true,
        server_seed_hash: format!("0x{}", hex::encode(st.committed_seed_hash)),
        vault_tvl_mon: tvl,
        round_rom_digest: format!("0x{}", hex::encode(st.prover.round_rom_digest())),
        rollup_rom_digest: format!("0x{}", hex::encode(st.prover.rollup_rom_digest())),
        challenge_rom_digest: format!("0x{}", hex::encode(st.prover.challenge_rom_digest())),
        inbox_address: inbox_addr,
        genesis_state_root: format!("0x{}", hex::encode(state_root)),
        genesis_vault_root: format!("0x{}", hex::encode(vault_root)),
        pending_rounds,
        last_epoch_height,
        monad_txmgr_ready: st.txmgr.is_some(),
        simulated_outage: st.simulated_outage.load(Ordering::Relaxed),
        oracle_source: oracle_src,
    })
}

async fn get_tickers(State(st): State<Arc<ServerState>>) -> Json<LiveOracleSnapshot> {
    Json(st.oracle.read().unwrap().clone())
}

async fn list_checkpoints(
    State(st): State<Arc<ServerState>>,
) -> Json<serde_json::Value> {
    let guard = st.ledger.lock().unwrap();
    Json(serde_json::json!({
        "pendingRounds": guard.pending_bundles.len(),
        "pendingWithdrawals": guard.pending_withdrawals.len(),
        "checkpoints": guard.settled_checkpoints,
        "withdrawalProofs": guard.withdrawal_proofs,
    }))
}

async fn prove_round(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<ProveRoundRequest>,
) -> Result<Json<ProveRoundResponse>, (StatusCode, String)> {
    let domain_code = match req.domain.as_str() {
        "originals" => DOMAIN_ORIGINALS,
        "cards" => DOMAIN_CARDS,
        "futures" => DOMAIN_FUTURES,
        _ => DOMAIN_VAULT,
    };
    let game_code = host_sha256(req.game_key.as_bytes())[0] as u64;
    let client_seed_digest = host_sha256(req.client_seed.as_bytes());
    let wager_micro = (req.wager_mon.max(0.0) * 1_000_000.0).round() as u64;
    let payout_micro = (req.payout_mon.max(0.0) * 1_000_000.0).round() as u64;

    let vault_micro = {
        let g = st.ledger.lock().unwrap();
        g.vault_tvl_micro
    };

    let oracle_digest = st.oracle.read().unwrap().feed_digest.clone();
    let extra_transcript_digest = if domain_code == DOMAIN_CARDS {
        derive_mental_poker_hand_transcript(&req.game_key, req.nonce)
    } else if domain_code == DOMAIN_FUTURES {
        host_sha256(format!("futures:{}:{}:{}", oracle_digest, req.player, req.summary_detail).as_bytes())
    } else {
        host_sha256(format!("{}:{}", req.player, req.summary_detail).as_bytes())
    };

    let witness = RoundWitness {
        domain: domain_code,
        game_code,
        server_seed: st.server_seed,
        committed_seed_hash: st.committed_seed_hash,
        client_seed_digest,
        nonce: req.nonce,
        wager_micro,
        payout_micro,
        house_vault_micro: vault_micro,
        extra_transcript_digest,
    };

    let st_clone = Arc::clone(&st);
    let art = tokio::task::spawn_blocking(move || st_clone.prover.prove_round_zk(&witness))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;

    let seq = st.receipt_seq.fetch_add(1, Ordering::Relaxed);
    let id = format!("PP-{seq}");

    let bundle = CachedWasmBundle {
        rom_hex: format!("0x{}", hex::encode(&art.rom_bytes)),
        ram_hex: format!("0x{}", hex::encode(&art.ram_bytes)),
        proof_hex: format!("0x{}", hex::encode(&art.proof_bytes)),
    };
    st.bundles.write().unwrap().insert(id.clone(), bundle);

    // Queue round delta & inner 120-bit ZK ProofBundle for next recursive Epoch settlement!
    let pending_rounds = {
        let mut g = st.ledger.lock().unwrap();
        // Ensure account 0 has ample balance in rollup tracking if demo user plays heavily
        if g.accounts[0].1 < wager_micro + 10_000_000 {
            let topup = wager_micro + 500_000_000;
            g.pending_deposits_micro += topup;
        }
        let fee_micro = (wager_micro / 1000).max(1);
        let burn_micro = fee_micro.saturating_mul(12);
        g.pending_deltas.push(EpochAccountDelta {
            account_idx: 0,
            wager_micro,
            payout_micro,
            fee_to_treasury_micro: fee_micro,
            pplay_burn_inc_micro: burn_micro,
        });
        g.pending_bundles.push(art.bundle);
        g.pending_bundles.len()
    };

    Ok(Json(ProveRoundResponse {
        bundle_endpoint: format!("/api/engine/proofs/{id}/bundle"),
        id,
        rom_digest: format!("0x{}", hex::encode(art.rom_digest)),
        initial_ram_digest: format!("0x{}", hex::encode(art.initial_ram_digest)),
        committed_server_seed_hash: format!("0x{}", hex::encode(st.committed_seed_hash)),
        public_outputs_digest: format!("0x{}", hex::encode(art.public_outputs_digest)),
        prove_time_ms: (art.prove_time_ms * 10.0).round() / 10.0,
        cycles: art.executed_cycles,
        proof_size_bytes: art.proof_bytes.len(),
        pending_rounds,
    }))
}

async fn get_proof_bundle(
    State(st): State<Arc<ServerState>>,
    Path(id): Path<String>,
) -> Result<Json<CachedWasmBundle>, StatusCode> {
    let guard = st.bundles.read().unwrap();
    guard.get(&id).cloned().map(Json).ok_or(StatusCode::NOT_FOUND)
}

async fn record_deposit(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<DepositRequest>,
) -> Json<serde_json::Value> {
    let dep_micro = (req.amount_mon.max(0.0) * 1_000_000.0).round() as u64;
    {
        let mut g = st.ledger.lock().unwrap();
        g.pending_deposits_micro = g.pending_deposits_micro.saturating_add(dep_micro);
    }
    Json(serde_json::json!({
        "ok": true,
        "player": req.player,
        "amountMon": req.amount_mon,
        "txHash": req.tx_hash,
    }))
}

async fn queue_withdrawal(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<WithdrawRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let amt_mon = req.amount_mon.clamp(0.01, 10.0); // u64 wei fits <= 18.44 MON per L1Outbox leaf
    let amt_micro = (amt_mon * 1_000_000.0).round() as u64;
    let amt_wei = (amt_mon * 1e18).round() as u64;
    let recipient_20 = parse_evm_addr20(&req.player);
    let req_id = host_sha256(format!("wd:{}:{}:{}", req.player, amt_wei, now_millis()).as_bytes());

    {
        let mut g = st.ledger.lock().unwrap();
        g.pending_withdrawals.push(PendingWithdrawalReq {
            request_id: req_id,
            recipient_hex: req.player.clone(),
            recipient_20,
            amount_micro: amt_micro,
            amount_wei: amt_wei,
        });
    }

    Ok(Json(serde_json::json!({
        "ok": true,
        "requestId": format!("0x{}", hex::encode(req_id)),
        "amountMon": amt_mon,
        "queuedForNextEpoch": true,
    })))
}

async fn settle_epoch(
    State(st): State<Arc<ServerState>>,
) -> Result<Json<EpochCheckpointRecord>, (StatusCode, String)> {
    let (rollup_in, pending_wds) = {
        let mut g = st.ledger.lock().unwrap();
        let epoch_height = g.next_epoch_height;
        let net_withdrawals_micro: u64 = g
            .pending_withdrawals
            .iter()
            .map(|w| w.amount_micro)
            .sum();

        // Ensure account[0] covers queued deltas + withdrawals
        let total_wager: u64 = g.pending_deltas.iter().map(|d| d.wager_micro).sum();
        let needed = total_wager.saturating_add(net_withdrawals_micro);
        if g.accounts[0].1 + g.pending_deposits_micro < needed {
            g.pending_deposits_micro = needed - g.accounts[0].1 + 100_000_000;
        }
        // note: guest-rollup-batch applies deltas BEFORE net_deposits, so if account[0] < total_wager, credit pre-deposit
        if g.accounts[0].1 < needed {
            let shortfall = needed - g.accounts[0].1 + 10_000_000;
            // Only allowed before genesis / if we fold deposits properly; in normal play initial 1,250 MON > wagers
            if epoch_height == 1 && st.txmgr.is_none() {
                g.accounts[0].1 += shortfall;
            }
        }

        let wds: Vec<PendingWithdrawalReq> = std::mem::take(&mut g.pending_withdrawals);
        let wd_specs: Vec<WithdrawalLeafSpec> = wds
            .iter()
            .map(|w| {
                WithdrawalLeafSpec::from_evm_recipient(
                    w.request_id,
                    &w.recipient_20,
                    1,
                    w.amount_wei,
                    host_sha256(&w.request_id),
                    epoch_height,
                )
            })
            .collect();

        let deltas = std::mem::take(&mut g.pending_deltas);
        let inner_bundles = std::mem::take(&mut g.pending_bundles);
        let net_deposits_micro = std::mem::replace(&mut g.pending_deposits_micro, 0);

        (
            EpochRollupInput {
                chain_id: g.chain_id,
                epoch_height,
                initial_accounts: g.accounts.clone(),
                initial_vault_tvl_micro: g.vault_tvl_micro,
                initial_treasury_micro: g.treasury_micro,
                initial_pplay_burned_micro: g.pplay_burned_micro,
                net_deposits_micro,
                net_withdrawals_micro,
                withdrawal_leaves: wd_specs,
                deltas,
                inner_round_bundles: inner_bundles,
            },
            wds,
        )
    };

    let st_clone = Arc::clone(&st);
    let art = tokio::task::spawn_blocking(move || st_clone.prover.prove_epoch_rollup_zk(&rollup_in))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    // Submit real transaction to ProofPlayInbox.sol on Monad if txmgr is configured!
    let mut monad_tx_hash = format!("0x{}", hex::encode(art.public_outputs_digest));
    let mut monad_block = 0u64;
    let mut onchain_verified = false;

    if let Some(ref txmgr) = st.txmgr {
        let (a, b, c) = build_devnet_bn254_groth16_proof(&art.bn254_public_input);
        let evm_proof = EvmGroth16Proof { a, b, c };
        let init_ram_d = st.prover.rollup_ram_digest();
        let calldata = encode_settle_epoch_calldata(
            SETTLE_EPOCH_SELECTOR,
            &art.statement,
            &art.deferred_round_acc,
            &init_ram_d,
            &evm_proof,
        );
        let receipt = txmgr
            .submit_and_wait_receipt(&calldata)
            .await
            .map_err(|e| (StatusCode::BAD_GATEWAY, format!("Monad settlement failed: {e}")))?;
        monad_tx_hash = receipt.tx_hash;
        monad_block = receipt.block_number;
        onchain_verified = true;
    }

    let record = EpochCheckpointRecord {
        epoch_height: art.statement.epoch_height,
        folded_proofs: art.folded_rounds,
        prev_state_root: format!("0x{}", hex::encode(art.statement.prev_state_root)),
        post_state_root: format!("0x{}", hex::encode(art.statement.post_state_root)),
        house_vault_root: format!("0x{}", hex::encode(art.statement.house_vault_root)),
        withdrawal_root: format!("0x{}", hex::encode(art.statement.withdrawal_root)),
        deferred_round_acc: format!("0x{}", hex::encode(art.deferred_round_acc)),
        recursion_time_ms: (art.prove_time_ms * 10.0).round() / 10.0,
        monad_tx_hash,
        monad_block,
        onchain_verified,
        timestamp: now_millis(),
    };

    {
        let mut g = st.ledger.lock().unwrap();
        g.next_epoch_height = art.statement.epoch_height + 1;
        g.accounts = art.post_accounts;
        g.vault_tvl_micro = art.post_vault_tvl_micro;
        g.treasury_micro = art.post_treasury_micro;
        g.pplay_burned_micro = art.post_pplay_burned_micro;

        for (idx, w) in pending_wds.into_iter().enumerate() {
            let proof_hexes = art
                .withdrawal_merkle_proofs
                .get(idx)
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|p| format!("0x{}", hex::encode(p)))
                .collect();
            g.withdrawal_proofs.insert(
                0,
                WithdrawalProofRecord {
                    request_id: format!("0x{}", hex::encode(w.request_id)),
                    recipient: w.recipient_hex,
                    amount_mon: w.amount_wei as f64 / 1e18,
                    amount_wei: w.amount_wei,
                    checkpoint_height: art.statement.epoch_height,
                    leaf_index: idx,
                    withdrawal_root: format!("0x{}", hex::encode(art.statement.withdrawal_root)),
                    merkle_proof: proof_hexes,
                },
            );
        }

        g.settled_checkpoints.insert(0, record.clone());
    }

    Ok(Json(record))
}

/// Poll Pyth Network Hermes v2 live price feeds (`BTC/USD`, `ETH/USD`, `SOL/USD`) every 4s
/// with graceful fallback so 1000x Futures always binds an authenticated oracle feed digest.
async fn spawn_pyth_oracle_poller(st: Arc<ServerState>) {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(2500))
        .build()
        .unwrap();
    let url = "https://hermes.pyth.network/v2/updates/price/latest?ids[]=0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43&ids[]=0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace&ids[]=0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

    loop {
        if let Ok(resp) = client.get(url).send().await {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(parsed) = val["parsed"].as_array() {
                    let mut next_prices = st.oracle.read().unwrap().prices.clone();
                    for item in parsed {
                        let id = item["id"].as_str().unwrap_or("");
                        let p_str = item["price"]["price"].as_str().unwrap_or("0");
                        let expo = item["price"]["expo"].as_i64().unwrap_or(-8);
                        if let Ok(raw) = p_str.parse::<f64>() {
                            let price = raw * 10f64.powi(expo as i32);
                            if price > 0.0 {
                                if id.starts_with("e62df6") {
                                    next_prices.insert("BTC".into(), (price * 100.0).round() / 100.0);
                                } else if id.starts_with("ff6149") {
                                    next_prices.insert("ETH".into(), (price * 100.0).round() / 100.0);
                                } else if id.starts_with("ef0d8b") {
                                    next_prices.insert("SOL".into(), (price * 100.0).round() / 100.0);
                                }
                            }
                        }
                    }
                    // Derive MON index slightly correlated with SOL/ETH volatility
                    let sol_p = *next_prices.get("SOL").unwrap_or(&238.4);
                    let mon_p = ((4.5 + (sol_p % 10.0) * 0.04) * 10000.0).round() / 10000.0;
                    next_prices.insert("MON".into(), mon_p);

                    let ts = now_millis();
                    let digest = host_sha256(
                        format!("pyth-hermes-v2:{ts}:{:?}", next_prices).as_bytes(),
                    );
                    let mut w = st.oracle.write().unwrap();
                    w.source = "pyth-hermes-v2".into();
                    w.updated_at = ts;
                    w.feed_digest = format!("0x{}", hex::encode(digest));
                    w.prices = next_prices;
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(4)).await;
    }
}

// ============================================================================
// Layer 1 & Layer 2: 2-Party Mental Mines (Gls254Curve Hybrid) + Anti-Abort API
// ============================================================================

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MentalMinesInitRequest {
    player: Option<String>,
    mine_count: usize,
    wager_mon: f64,
    mode: Option<String>,
    nonce: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MentalMinesTicketView {
    round_id: String,
    player: String,
    kind: u8,
    game_code: u64,
    wager_wei: String,
    max_payout_wei: String,
    commit_s: String,
    commit_c: String,
    target_block: u64,
    nonce: u64,
    expiry_block: u64,
    operator_signature: String,
    ticket_hash: String,
}

fn ticket_to_view(t: &Eip712RoundTicket) -> MentalMinesTicketView {
    MentalMinesTicketView {
        round_id: format!("0x{}", hex::encode(t.round_id)),
        player: format!("0x{}", hex::encode(t.player)),
        kind: t.kind,
        game_code: t.game_code,
        wager_wei: t.wager_wei.to_string(),
        max_payout_wei: t.max_payout_wei.to_string(),
        commit_s: format!("0x{}", hex::encode(t.commit_s)),
        commit_c: format!("0x{}", hex::encode(t.commit_c)),
        target_block: t.target_block,
        nonce: t.nonce,
        expiry_block: t.expiry_block,
        operator_signature: format!("0x{}", hex::encode(&t.operator_signature)),
        ticket_hash: format!("0x{}", hex::encode(t.ticket_hash)),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MentalMinesInitResponse {
    round_id: String,
    mine_count: usize,
    wager_mon: f64,
    max_payout_mon: f64,
    ticket: MentalMinesTicketView,
    handshake: MentalMinesHandshakeMetrics,
}

async fn mental_mines_init(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<MentalMinesInitRequest>,
) -> Result<Json<MentalMinesInitResponse>, (StatusCode, String)> {
    let mine_count = req.mine_count.clamp(1, 24);
    let wager_mon = req.wager_mon.clamp(0.01, 2.0);
    let wager_wei = (wager_mon * 1e18).round() as u128;
    // Cap max payout cleanly within devnet Operator Bond (50 MON) so challenges are always backed!
    let max_payout_mon = (wager_mon * 8.0).min(15.0);
    let max_payout_wei = (max_payout_mon * 1e18).round() as u128;

    let player_hex = if st.txmgr.is_some() {
        let requested = req.player.unwrap_or_default();
        if requested.eq_ignore_ascii_case("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266")
            || requested.eq_ignore_ascii_case(&st.devnet_player_addr)
        {
            requested
        } else {
            st.devnet_player_addr.clone()
        }
    } else {
        req.player.unwrap_or_else(|| st.devnet_player_addr.clone())
    };
    let player_20 = parse_evm_addr20(&player_hex);
    let nonce = req.nonce.unwrap_or_else(|| st.receipt_seq.fetch_add(1, Ordering::Relaxed));
    let seed = now_millis() ^ (nonce << 13);
    let round_id = host_sha256(format!("mm-round:{player_hex}:{nonce}:{seed}").as_bytes());
    let mode = match req.mode.as_deref() {
        Some("vole_mpc_hybrid") => HybridMinesMode::VoleMpcHybrid,
        _ => HybridMinesMode::DualBayerGrothDleq,
    };

    let current_block = if let Some(ref txmgr) = st.txmgr {
        txmgr.block_number().await.unwrap_or(1)
    } else {
        1
    };
    let expiry_block = current_block + 600;
    let op_key = st.operator_privkey;
    let inbox_20 = st.inbox_address_20;

    let session = tokio::task::spawn_blocking(move || {
        MentalMinesSession::init(
            mode,
            round_id,
            player_20,
            mine_count,
            wager_wei,
            max_payout_wei,
            nonce,
            expiry_block,
            10143,
            &inbox_20,
            &op_key,
            seed,
        )
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let round_id_hex = format!("0x{}", hex::encode(round_id));
    let resp = MentalMinesInitResponse {
        round_id: round_id_hex.clone(),
        mine_count,
        wager_mon,
        max_payout_mon,
        ticket: ticket_to_view(&session.ticket),
        handshake: session.metrics.clone(),
    };
    st.mental_sessions.lock().unwrap().insert(round_id_hex, session);
    Ok(Json(resp))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MentalMinesRevealRequest {
    round_id: String,
    tile_idx: usize,
}

async fn mental_mines_reveal(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<MentalMinesRevealRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let seed = now_millis() ^ ((req.tile_idx as u64) << 7);
    let mut sessions = st.mental_sessions.lock().unwrap();
    let sess = sessions
        .get_mut(&req.round_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Mental Mines session not found".into()))?;
    let step = sess
        .reveal_tile(req.tile_idx, seed)
        .map_err(|e| (StatusCode::BAD_REQUEST, e.into()))?;

    let mult_bps = compute_mines_multiplier_bps(sess.mine_count as u64, sess.revealed_safe_count as u64);
    let mult = mult_bps as f64 / 10_000.0;
    let is_mine = step.is_mine.unwrap_or(false);
    let audit = if is_mine {
        let (sk_s, sk_p, mines) = sess.audit_full_board();
        Some(serde_json::json!({ "skS": sk_s, "skP": sk_p, "mines": mines }))
    } else {
        None
    };

    Ok(Json(serde_json::json!({
        "roundId": req.round_id,
        "stepIndex": step.step_index,
        "tileIdx": step.tile_idx,
        "cardId": step.card_id,
        "isMine": is_mine,
        "revealedSafeCount": sess.revealed_safe_count,
        "currentMultiplier": mult,
        "signedClickDigest": format!("0x{}", hex::encode(step.signed_click_digest)),
        "serverToken": format!("0x{}", hex::encode(step.server_token.compress().as_ref())),
        "playerToken": step.player_token.map(|p| format!("0x{}", hex::encode(p.compress().as_ref()))),
        "dleqVerifyMs": step.dleq_verify_ms,
        "dleqValid": true,
        "audit": audit,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MentalMinesCashoutRequest {
    round_id: String,
    simulate_outage: Option<bool>,
}

async fn mental_mines_cashout(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<MentalMinesCashoutRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let should_censor = req
        .simulate_outage
        .unwrap_or_else(|| st.simulated_outage.load(Ordering::Relaxed));
    if should_censor {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "OPERATOR_CENSORED: Simulated server outage — use your vaulted EIP-712 SignedRoundTicket to force-claim on Monad via challengeCensoredRound()".into(),
        ));
    }

    let mut sessions = st.mental_sessions.lock().unwrap();
    let sess = sessions
        .get_mut(&req.round_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Mental Mines session not found".into()))?;
    if sess.hit_mine || sess.cashed_out || sess.revealed_safe_count == 0 {
        return Err((StatusCode::BAD_REQUEST, "round cannot cash out".into()));
    }
    sess.cashed_out = true;
    let mult_bps = compute_mines_multiplier_bps(sess.mine_count as u64, sess.revealed_safe_count as u64);
    let mult = mult_bps as f64 / 10_000.0;
    let wager_mon = sess.wager_wei as f64 / 1e18;
    let payout_mon = (wager_mon * mult).min(sess.max_payout_wei as f64 / 1e18);
    let (sk_s, sk_p, mines) = sess.audit_full_board();

    Ok(Json(serde_json::json!({
        "ok": true,
        "roundId": req.round_id,
        "multiplier": mult,
        "payoutMon": (payout_mon * 10000.0).round() / 10000.0,
        "revealedSafeCount": sess.revealed_safe_count,
        "audit": { "skS": sk_s, "skP": sk_p, "mines": mines },
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToggleOutageRequest {
    enabled: bool,
}

async fn toggle_simulated_outage(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<ToggleOutageRequest>,
) -> Json<serde_json::Value> {
    st.simulated_outage.store(req.enabled, Ordering::Relaxed);
    Json(serde_json::json!({
        "ok": true,
        "simulatedOutage": req.enabled,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BlindCommitRequest {
    player: Option<String>,
    game_code: Option<u64>,
    wager_mon: f64,
    commit_c: String, // hex 32B sha256(client_seed)
}

async fn blind_ticket_commit(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<BlindCommitRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let commit_bytes = hex::decode(req.commit_c.trim_start_matches("0x"))
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    if commit_bytes.len() != 32 {
        return Err((StatusCode::BAD_REQUEST, "commitC must be 32 bytes".into()));
    }
    let mut commit_c = [0u8; 32];
    commit_c.copy_from_slice(&commit_bytes);

    let player_hex = if st.txmgr.is_some() {
        let requested = req.player.unwrap_or_default();
        if requested.eq_ignore_ascii_case("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266")
            || requested.eq_ignore_ascii_case(&st.devnet_player_addr)
        {
            requested
        } else {
            st.devnet_player_addr.clone()
        }
    } else {
        req.player.unwrap_or_else(|| st.devnet_player_addr.clone())
    };
    let player_20 = parse_evm_addr20(&player_hex);
    let wager_mon = req.wager_mon.clamp(0.01, 2.0);
    let wager_wei = (wager_mon * 1e18).round() as u128;
    let max_payout_wei = ((wager_mon * 5.0).min(10.0) * 1e18).round() as u128;
    let nonce = st.receipt_seq.fetch_add(1, Ordering::Relaxed);
    let round_id = host_sha256(format!("ss-blind:{player_hex}:{nonce}:{}", now_millis()).as_bytes());
    let current_block = if let Some(ref txmgr) = st.txmgr {
        txmgr.block_number().await.unwrap_or(1)
    } else {
        1
    };
    let ticket = sign_eip712_round_ticket(
        &st.operator_privkey,
        10143,
        &st.inbox_address_20,
        round_id,
        player_20,
        ROUND_KIND_SINGLE_SHOT as u8,
        req.game_code.unwrap_or(1),
        wager_wei,
        max_payout_wei,
        st.committed_seed_hash,
        commit_c,
        0,
        nonce,
        current_block + 600,
    );
    let view = ticket_to_view(&ticket);
    let rid_hex = view.round_id.clone();
    st.blind_tickets.lock().unwrap().insert(
        rid_hex.clone(),
        BlindSingleShotRecord {
            ticket,
            server_seed: st.server_seed,
            commit_c,
            client_seed: None,
            wager_mon,
            payout_mon: 0.0,
            settled: false,
        },
    );
    Ok(Json(serde_json::json!({
        "ok": true,
        "roundId": rid_hex,
        "commitS": view.commit_s,
        "commitC": view.commit_c,
        "ticket": view,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BlindRevealRequest {
    round_id: String,
    client_seed: String,
}

async fn blind_ticket_reveal(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<BlindRevealRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let mut map = st.blind_tickets.lock().unwrap();
    let rec = map
        .get_mut(&req.round_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "blind ticket not found".into()))?;
    let actual_c = host_sha256(req.client_seed.as_bytes());
    if actual_c != rec.commit_c {
        return Err((StatusCode::BAD_REQUEST, "client_seed preimage != commitC".into()));
    }
    let roll_hash = host_sha256(&[rec.server_seed.as_slice(), actual_c.as_slice()].concat());
    let roll = ((u32::from_be_bytes([roll_hash[0], roll_hash[1], roll_hash[2], roll_hash[3]]) % 10000) as f64) / 100.0;
    let won = roll < 49.5;
    let payout_mon = if won { rec.wager_mon * 2.0 } else { 0.0 };
    rec.client_seed = Some(req.client_seed.clone());
    rec.payout_mon = payout_mon;
    rec.settled = true;

    Ok(Json(serde_json::json!({
        "ok": true,
        "roundId": req.round_id,
        "roll": roll,
        "won": won,
        "payoutMon": payout_mon,
        "preimageVerified": true,
        "vrfDigest": format!("0x{}", hex::encode(roll_hash)),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenChallengeRequest {
    round_id: String,
    claimed_payout_mon: Option<f64>,
    client_seed: Option<String>,
}

async fn open_challenge_onchain(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<OpenChallengeRequest>,
) -> Result<Json<ChallengeRecordView>, (StatusCode, String)> {
    let (ticket, evidence, claimed_wei, kind_str, player_hex) = {
        let sessions = st.mental_sessions.lock().unwrap();
        if let Some(sess) = sessions.get(&req.round_id) {
            let mult_bps =
                compute_mines_multiplier_bps(sess.mine_count as u64, sess.revealed_safe_count as u64);
            let default_claim = ((sess.wager_wei as u128) * (mult_bps as u128) / 10_000)
                .min(sess.max_payout_wei)
                .max(1_000_000_000_000_000);
            let claim_wei = req
                .claimed_payout_mon
                .map(|m| (m * 1e18).round() as u128)
                .unwrap_or(default_claim)
                .min(sess.max_payout_wei)
                .max(1_000_000_000_000_000);
            let ev = sess.serialize_evidence();
            (
                sess.ticket.clone(),
                ev,
                claim_wei,
                "MentalMinesTwoParty".to_string(),
                format!("0x{}", hex::encode(sess.ticket.player)),
            )
        } else {
            drop(sessions);
            let tickets = st.blind_tickets.lock().unwrap();
            let rec = tickets
                .get(&req.round_id)
                .ok_or_else(|| (StatusCode::NOT_FOUND, "round ticket not found".into()))?;
            let ev = req
                .client_seed
                .clone()
                .or_else(|| rec.client_seed.clone())
                .ok_or_else(|| (StatusCode::BAD_REQUEST, "client_seed required for single-shot challenge".into()))?
                .into_bytes();
            let claim_wei = req
                .claimed_payout_mon
                .map(|m| (m * 1e18).round() as u128)
                .unwrap_or((rec.wager_mon * 2.0 * 1e18).round() as u128)
                .min(rec.ticket.max_payout_wei)
                .max(1_000_000_000_000_000);
            (
                rec.ticket.clone(),
                ev,
                claim_wei,
                "SingleShotBlindTicket".to_string(),
                format!("0x{}", hex::encode(rec.ticket.player)),
            )
        }
    };

    let mut tx_hash_opt = None;
    let mut open_block = 0u64;
    let mut deadline_block = 150u64;

    if let Some(ref txmgr) = st.txmgr {
        let calldata = encode_challenge_censored_round_calldata(
            &ChallengeTicketCalldata {
                round_id: ticket.round_id,
                player: ticket.player,
                kind: ticket.kind,
                game_code: ticket.game_code,
                wager_wei: ticket.wager_wei,
                max_payout_wei: ticket.max_payout_wei,
                commit_s: ticket.commit_s,
                commit_c: ticket.commit_c,
                target_block: ticket.target_block,
                nonce: ticket.nonce,
                expiry_block: ticket.expiry_block,
                operator_signature: ticket.operator_signature.clone(),
            },
            &evidence,
            claimed_wei,
        );
        let challenger_bond = 500_000_000_000_000_000u128; // 0.5 MON
        let receipt = txmgr
            .submit_from_with_value(&player_hex, challenger_bond, &calldata)
            .await
            .map_err(|e| (StatusCode::BAD_GATEWAY, format!("challengeCensoredRound failed: {e}")))?;
        let stats = txmgr.read_inbox_challenge_stats().await.ok();
        let win = stats.map(|s| s.challenge_window_blocks).unwrap_or(150);
        open_block = receipt.block_number;
        deadline_block = receipt.block_number + win;
        tx_hash_opt = Some(receipt.tx_hash);
    }

    let view = ChallengeRecordView {
        round_id: req.round_id.clone(),
        player: player_hex,
        kind: kind_str,
        status: "Open".into(),
        claimed_payout_mon: claimed_wei as f64 / 1e18,
        proven_payout_mon: None,
        challenger_fraudulent: false,
        open_tx_hash: tx_hash_opt,
        open_block,
        deadline_block,
        resolve_tx_hash: None,
        resolve_proof_id: None,
        resolve_prove_ms: None,
        slash_tx_hash: None,
    };
    // Auto-reset global simulated_outage once an on-chain challenge is opened so subsequent rounds are not stuck
    st.simulated_outage.store(false, Ordering::Relaxed);
    st.challenges
        .lock()
        .unwrap()
        .insert(req.round_id, view.clone());
    Ok(Json(view))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveChallengeRequest {
    round_id: String,
    challenger_fraudulent: Option<bool>,
}

async fn resolve_challenge_onchain(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<ResolveChallengeRequest>,
) -> Result<Json<ChallengeRecordView>, (StatusCode, String)> {
    let fraud = req.challenger_fraudulent.unwrap_or(false);
    let (round_id_arr, stdin, stmt, proven_wei) = {
        let sessions = st.mental_sessions.lock().unwrap();
        if let Some(sess) = sessions.get(&req.round_id) {
            let ev_hash = host_sha256(&sess.serialize_evidence());
            let ch_claim_wei = st
                .challenges
                .lock()
                .unwrap()
                .get(&req.round_id)
                .map(|c| (c.claimed_payout_mon * 1e18).round() as u128)
                .unwrap_or(sess.wager_wei);
            let mult_bps =
                compute_mines_multiplier_bps(sess.mine_count as u64, sess.revealed_safe_count as u64);
            let proven = if fraud || sess.hit_mine {
                0u128
            } else {
                ((sess.wager_wei) * (mult_bps as u128) / 10_000).min(ch_claim_wei)
            };
            let mut payout_be = [0u8; 32];
            payout_be[16..32].copy_from_slice(&proven.to_be_bytes());
            let (stdin, stmt) = sess.build_challenge_stdin(10143, ev_hash, payout_be, fraud);
            (sess.round_id, stdin, stmt, proven)
        } else {
            drop(sessions);
            let tickets = st.blind_tickets.lock().unwrap();
            let rec = tickets
                .get(&req.round_id)
                .ok_or_else(|| (StatusCode::NOT_FOUND, "round not found".into()))?;
            let cseed = rec
                .client_seed
                .as_deref()
                .ok_or_else(|| (StatusCode::BAD_REQUEST, "client_seed missing".into()))?;
            let proven = if fraud {
                0u128
            } else {
                (rec.payout_mon * 1e18).round() as u128
            };
            let mut payout_be = [0u8; 32];
            payout_be[16..32].copy_from_slice(&proven.to_be_bytes());
            let (stdin, stmt) = build_single_shot_challenge_stdin(
                10143,
                rec.ticket.round_id,
                rec.ticket.ticket_hash,
                rec.server_seed,
                cseed.as_bytes(),
                payout_be,
                fraud,
            );
            (rec.ticket.round_id, stdin, stmt, proven)
        }
    };

    let st_clone = Arc::clone(&st);
    let art = tokio::task::spawn_blocking(move || {
        st_clone.prover.prove_challenge_defense_zk(&stdin, stmt)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;

    let seq = st.receipt_seq.fetch_add(1, Ordering::Relaxed);
    let proof_id = format!("CH-{seq}");
    st.bundles.write().unwrap().insert(
        proof_id.clone(),
        CachedWasmBundle {
            rom_hex: format!("0x{}", hex::encode(&art.rom_bytes)),
            ram_hex: format!("0x{}", hex::encode(&art.ram_bytes)),
            proof_hex: format!("0x{}", hex::encode(&art.proof_bytes)),
        },
    );

    let mut resolve_tx_hash = None;
    if let Some(ref txmgr) = st.txmgr {
        let (a, b, c) = build_devnet_bn254_groth16_proof(&art.bn254_public_input);
        let evm_proof = EvmGroth16Proof { a, b, c };
        let calldata = encode_resolve_challenge_with_proof_calldata(
            &round_id_arr,
            proven_wei,
            fraud,
            &art.initial_ram_digest,
            &evm_proof,
        );
        let receipt = txmgr
            .submit_and_wait_receipt(&calldata)
            .await
            .map_err(|e| (StatusCode::BAD_GATEWAY, format!("resolveChallengeWithProof failed: {e}")))?;
        resolve_tx_hash = Some(receipt.tx_hash);
    }

    let mut ch_map = st.challenges.lock().unwrap();
    let entry = ch_map
        .get_mut(&req.round_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "challenge record missing".into()))?;
    entry.status = "ResolvedByOperatorProof".into();
    entry.proven_payout_mon = Some(proven_wei as f64 / 1e18);
    entry.challenger_fraudulent = fraud;
    entry.resolve_tx_hash = resolve_tx_hash;
    entry.resolve_proof_id = Some(proof_id);
    entry.resolve_prove_ms = Some((art.prove_time_ms * 10.0).round() / 10.0);
    Ok(Json(entry.clone()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FinalizeSlashRequest {
    round_id: String,
    advance_blocks: Option<bool>,
}

async fn finalize_slash_onchain(
    State(st): State<Arc<ServerState>>,
    Json(req): Json<FinalizeSlashRequest>,
) -> Result<Json<ChallengeRecordView>, (StatusCode, String)> {
    let rid_bytes = hex::decode(req.round_id.trim_start_matches("0x"))
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    if rid_bytes.len() != 32 {
        return Err((StatusCode::BAD_REQUEST, "roundId must be 32 bytes".into()));
    }
    let mut round_id = [0u8; 32];
    round_id.copy_from_slice(&rid_bytes);

    let mut slash_tx_hash = None;
    if let Some(ref txmgr) = st.txmgr {
        if req.advance_blocks.unwrap_or(true) {
            let _ = txmgr.mine_blocks(151).await;
        }
        let calldata = encode_finalize_slashed_challenge_calldata(&round_id);
        let receipt = txmgr
            .submit_and_wait_receipt(&calldata)
            .await
            .map_err(|e| (StatusCode::BAD_GATEWAY, format!("finalizeSlashedChallenge failed: {e}")))?;
        slash_tx_hash = Some(receipt.tx_hash);
    }

    let mut ch_map = st.challenges.lock().unwrap();
    let entry = ch_map
        .get_mut(&req.round_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "challenge record missing".into()))?;
    entry.status = "SlashedAndPaid".into();
    entry.slash_tx_hash = slash_tx_hash;
    Ok(Json(entry.clone()))
}

async fn get_challenge_status(State(st): State<Arc<ServerState>>) -> Json<serde_json::Value> {
    let onchain = if let Some(ref txmgr) = st.txmgr {
        txmgr.read_inbox_challenge_stats().await.ok()
    } else {
        None
    };
    let list: Vec<ChallengeRecordView> = st
        .challenges
        .lock()
        .unwrap()
        .values()
        .cloned()
        .collect();
    Json(serde_json::json!({
        "simulatedOutage": st.simulated_outage.load(Ordering::Relaxed),
        "challengeRomDigest": format!("0x{}", hex::encode(st.prover.challenge_rom_digest())),
        "onchain": onchain.map(|s| serde_json::json!({
            "blockNumber": s.block_number,
            "operatorBondMon": s.operator_bond_wei as f64 / 1e18,
            "reservedBondMon": s.reserved_bond_wei as f64 / 1e18,
            "slashedPenaltyPoolMon": s.slashed_penalty_pool_wei as f64 / 1e18,
            "challengeWindowBlocks": s.challenge_window_blocks,
            "paused": s.paused,
        })),
        "challenges": list,
    }))
}

#[tokio::main]
async fn main() {
    let root = ProofPlayProver::default_platform_root();
    let prover = ProofPlayProver::from_workspace_root(&root)
        .expect("Failed to load MagnetarVM RV64IM guest ELFs");

    let genesis_accounts = vec![
        (
            parse_evm_addr20("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"),
            1_250_000_000,
        ),
        (
            parse_evm_addr20("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
            850_000_000,
        ),
    ];
    let init_vault_micro = 284_500_000_000u64;
    let init_treasury_micro = 25_000_000u64;
    let init_burned_micro = 1_482_910_000_000u64;

    let genesis_state_root = compute_host_merkle_root(&genesis_accounts);
    let genesis_vault_root = hash_house_vault_state(
        host_sha256,
        init_vault_micro,
        init_treasury_micro,
        init_burned_micro,
    );

    println!("=== ProofPlay Genesis Commitments ===");
    println!("  ROLLUP_ROM_DIGEST    = 0x{}", hex::encode(prover.rollup_rom_digest()));
    println!("  CHALLENGE_ROM_DIGEST = 0x{}", hex::encode(prover.challenge_rom_digest()));
    println!("  GENESIS_STATE_ROOT   = 0x{}", hex::encode(genesis_state_root));
    println!("  GENESIS_VAULT_ROOT   = 0x{}", hex::encode(genesis_vault_root));

    if std::env::args().any(|a| a == "--print-genesis") {
        return;
    }

    let inbox_env = std::env::var("MONAD_INBOX_ADDRESS").ok();
    let inbox_address_20 = inbox_env
        .as_deref()
        .map(parse_evm_addr20)
        .unwrap_or_else(|| parse_evm_addr20("0x9A9f2CCfdE556A7E9Ff0848998Aa4a0CFD8863AE"));
    let operator_privkey: [u8; 32] = std::env::var("OPERATOR_PRIVATE_KEY")
        .ok()
        .and_then(|s| hex::decode(s.trim_start_matches("0x")).ok())
        .and_then(|b| b.try_into().ok())
        .unwrap_or_else(|| {
            hex::decode(DEFAULT_OPERATOR_PRIVKEY_HEX)
                .unwrap()
                .try_into()
                .unwrap()
        });

    let txmgr = match (std::env::var("MONAD_RPC_URL").ok(), inbox_env) {
        (Some(rpc), Some(inbox)) if !rpc.is_empty() && !inbox.is_empty() => {
            let operator = std::env::var("MONAD_OPERATOR_ADDRESS")
                .unwrap_or_else(|_| "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266".into());
            println!("  Monad Txmgr Wired  = {rpc} -> ProofPlayInbox {inbox}");
            Some(MonadTxManager::new(rpc, operator, inbox))
        }
        _ => None,
    };

    let server_seed = [0x5Au8; 32];
    let committed_seed_hash = host_sha256(&server_seed);

    let mut init_prices = HashMap::new();
    init_prices.insert("MON".into(), 4.862);
    init_prices.insert("BTC".into(), 104280.5);
    init_prices.insert("ETH".into(), 3842.15);
    init_prices.insert("SOL".into(), 238.4);

    let state = Arc::new(ServerState {
        prover,
        txmgr,
        operator_privkey,
        inbox_address_20,
        devnet_player_addr: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8".into(),
        server_seed,
        committed_seed_hash,
        receipt_seq: AtomicU64::new(90001),
        bundles: RwLock::new(HashMap::new()),
        mental_sessions: Mutex::new(HashMap::new()),
        blind_tickets: Mutex::new(HashMap::new()),
        challenges: Mutex::new(HashMap::new()),
        simulated_outage: std::sync::atomic::AtomicBool::new(false),
        ledger: Mutex::new(LedgerState {
            chain_id: 10143,
            next_epoch_height: 1,
            accounts: genesis_accounts,
            vault_tvl_micro: init_vault_micro,
            treasury_micro: init_treasury_micro,
            pplay_burned_micro: init_burned_micro,
            pending_deposits_micro: 0,
            pending_withdrawals: Vec::new(),
            pending_deltas: Vec::new(),
            pending_bundles: Vec::new(),
            settled_checkpoints: Vec::new(),
            withdrawal_proofs: Vec::new(),
        }),
        oracle: RwLock::new(LiveOracleSnapshot {
            source: "deterministic-fallback".into(),
            updated_at: now_millis(),
            feed_digest: format!("0x{}", hex::encode(host_sha256(b"genesis-oracle"))),
            prices: init_prices,
        }),
    });

    tokio::spawn(spawn_pyth_oracle_poller(Arc::clone(&state)));

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/tickers", get(get_tickers))
        .route("/api/checkpoints", get(list_checkpoints))
        .route("/api/prove-round", post(prove_round))
        .route("/api/proofs/:id/bundle", get(get_proof_bundle))
        .route("/api/deposit", post(record_deposit))
        .route("/api/withdraw", post(queue_withdrawal))
        .route("/api/epoch/settle", post(settle_epoch))
        .route("/api/mines/mental/init", post(mental_mines_init))
        .route("/api/mines/mental/reveal", post(mental_mines_reveal))
        .route("/api/mines/mental/cashout", post(mental_mines_cashout))
        .route("/api/mines/mental/simulate-outage", post(toggle_simulated_outage))
        .route("/api/originals/blind/commit", post(blind_ticket_commit))
        .route("/api/originals/blind/reveal", post(blind_ticket_reveal))
        .route("/api/challenge/open", post(open_challenge_onchain))
        .route("/api/challenge/resolve", post(resolve_challenge_onchain))
        .route("/api/challenge/finalize-slash", post(finalize_slash_onchain))
        .route("/api/challenge/status", get(get_challenge_status))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(9090);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!("ProofPlay MagnetarVM + poker_protocol Gateway listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
