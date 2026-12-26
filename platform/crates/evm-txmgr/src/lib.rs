//! Monad EVM JSON-RPC Settlement Transaction Manager (`evm-txmgr`).
//!
//! Replaces the legacy Starknet `starknet-txmgr` with a Monad-native EVM settlement client:
//! - Enforces Monad's gas-limit charging discipline (`gas_limit = ceil(estimate * 1.1) + 1`).
//! - Encodes `ProofPlayInbox.settleEpochCheckpoint` calldata matching Solidity ABI byte-for-byte.
//! - Polls `MonadBFT` single-slot receipts and confirms `status == 0x1`.

use proofplay_core::EpochPublicStatement;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::time::Duration;
use thiserror::Error;

/// `cast sig "settleEpochCheckpoint(uint64,bytes32,bytes32,bytes32,bytes32,uint64,bytes32,bytes32,(uint256[2],uint256[2][2],uint256[2]))"`
pub const SETTLE_EPOCH_SELECTOR: [u8; 4] = [0x07, 0xda, 0xd9, 0xfe];
/// `cast sig "challengeCensoredRound((bytes32,address,uint8,uint64,uint256,uint256,bytes32,bytes32,uint64,uint64,uint64,bytes),bytes,uint256)"`
pub const CHALLENGE_CENSORED_ROUND_SELECTOR: [u8; 4] = [0x1f, 0xa3, 0xf7, 0x3b];
/// `cast sig "resolveChallengeWithProof(bytes32,uint256,bool,bytes32,(uint256[2],uint256[2][2],uint256[2]))"`
pub const RESOLVE_CHALLENGE_SELECTOR: [u8; 4] = [0x1e, 0x6f, 0xe6, 0x97];
/// `cast sig "finalizeSlashedChallenge(bytes32)"`
pub const FINALIZE_SLASHED_SELECTOR: [u8; 4] = [0xb2, 0x0b, 0xb9, 0xfe];

pub const OPERATOR_BOND_SELECTOR: [u8; 4] = [0x39, 0xb8, 0xb0, 0x76];
pub const RESERVED_BOND_SELECTOR: [u8; 4] = [0x06, 0x53, 0x09, 0x1d];
pub const SLASHED_PENALTY_POOL_SELECTOR: [u8; 4] = [0xd0, 0x5e, 0x96, 0xa1];
pub const CHALLENGE_WINDOW_SELECTOR: [u8; 4] = [0x71, 0x13, 0x6d, 0x68];
pub const PAUSED_SELECTOR: [u8; 4] = [0x5c, 0x97, 0x5a, 0xbb];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxChallengeStats {
    pub block_number: u64,
    pub operator_bond_wei: u128,
    pub reserved_bond_wei: u128,
    pub slashed_penalty_pool_wei: u128,
    pub challenge_window_blocks: u64,
    pub paused: bool,
}

#[derive(Clone, Debug)]
pub struct ChallengeTicketCalldata {
    pub round_id: [u8; 32],
    pub player: [u8; 20],
    pub kind: u8,
    pub game_code: u64,
    pub wager_wei: u128,
    pub max_payout_wei: u128,
    pub commit_s: [u8; 32],
    pub commit_c: [u8; 32],
    pub target_block: u64,
    pub nonce: u64,
    pub expiry_block: u64,
    pub operator_signature: Vec<u8>,
}

fn push_u64_word(buf: &mut Vec<u8>, val: u64) {
    let mut w = [0u8; 32];
    w[24..32].copy_from_slice(&val.to_be_bytes());
    buf.extend_from_slice(&w);
}

fn push_u128_word(buf: &mut Vec<u8>, val: u128) {
    let mut w = [0u8; 32];
    w[16..32].copy_from_slice(&val.to_be_bytes());
    buf.extend_from_slice(&w);
}

fn push_addr_word(buf: &mut Vec<u8>, addr: &[u8; 20]) {
    let mut w = [0u8; 32];
    w[12..32].copy_from_slice(addr);
    buf.extend_from_slice(&w);
}

fn push_padded_bytes(buf: &mut Vec<u8>, data: &[u8]) {
    push_u64_word(buf, data.len() as u64);
    buf.extend_from_slice(data);
    let rem = data.len() % 32;
    if rem != 0 {
        buf.resize(buf.len() + (32 - rem), 0u8);
    }
}

/// ABI-encode `challengeCensoredRound(SignedRoundTicket, bytes, uint256)`.
pub fn encode_challenge_censored_round_calldata(
    ticket: &ChallengeTicketCalldata,
    evidence: &[u8],
    claimed_payout_wei: u128,
) -> Vec<u8> {
    let mut sig_padded = Vec::new();
    push_padded_bytes(&mut sig_padded, &ticket.operator_signature);

    // Build dynamic struct `ticket` body: 12 slots (offset to sig = 12 * 32 = 384) + sig_padded
    let mut ticket_body = Vec::with_capacity(12 * 32 + sig_padded.len());
    ticket_body.extend_from_slice(&ticket.round_id);
    push_addr_word(&mut ticket_body, &ticket.player);
    push_u64_word(&mut ticket_body, ticket.kind as u64);
    push_u64_word(&mut ticket_body, ticket.game_code);
    push_u128_word(&mut ticket_body, ticket.wager_wei);
    push_u128_word(&mut ticket_body, ticket.max_payout_wei);
    ticket_body.extend_from_slice(&ticket.commit_s);
    ticket_body.extend_from_slice(&ticket.commit_c);
    push_u64_word(&mut ticket_body, ticket.target_block);
    push_u64_word(&mut ticket_body, ticket.nonce);
    push_u64_word(&mut ticket_body, ticket.expiry_block);
    push_u64_word(&mut ticket_body, 12 * 32);
    ticket_body.extend_from_slice(&sig_padded);

    let mut ev_padded = Vec::new();
    push_padded_bytes(&mut ev_padded, evidence);

    // Top-level head: [offset(ticket)=96, offset(evidence)=96+ticket_body.len(), claimedPayoutWei]
    let ticket_offset = 3 * 32;
    let ev_offset = ticket_offset + ticket_body.len();
    let mut out = Vec::with_capacity(4 + ticket_offset + ticket_body.len() + ev_padded.len());
    out.extend_from_slice(&CHALLENGE_CENSORED_ROUND_SELECTOR);
    push_u64_word(&mut out, ticket_offset as u64);
    push_u64_word(&mut out, ev_offset as u64);
    push_u128_word(&mut out, claimed_payout_wei);
    out.extend_from_slice(&ticket_body);
    out.extend_from_slice(&ev_padded);
    out
}

/// ABI-encode `resolveChallengeWithProof(bytes32,uint256,bool,bytes32,Groth16Proof)`.
pub fn encode_resolve_challenge_with_proof_calldata(
    round_id: &[u8; 32],
    proven_payout_wei: u128,
    challenger_fraudulent: bool,
    initial_ram_digest: &[u8; 32],
    proof: &EvmGroth16Proof,
) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + 12 * 32);
    out.extend_from_slice(&RESOLVE_CHALLENGE_SELECTOR);
    out.extend_from_slice(round_id);
    push_u128_word(&mut out, proven_payout_wei);
    push_u64_word(&mut out, if challenger_fraudulent { 1 } else { 0 });
    out.extend_from_slice(initial_ram_digest);
    out.extend_from_slice(&proof.a[0]);
    out.extend_from_slice(&proof.a[1]);
    out.extend_from_slice(&proof.b[0][0]);
    out.extend_from_slice(&proof.b[0][1]);
    out.extend_from_slice(&proof.b[1][0]);
    out.extend_from_slice(&proof.b[1][1]);
    out.extend_from_slice(&proof.c[0]);
    out.extend_from_slice(&proof.c[1]);
    out
}

/// ABI-encode `finalizeSlashedChallenge(bytes32)`.
pub fn encode_finalize_slashed_challenge_calldata(round_id: &[u8; 32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + 32);
    out.extend_from_slice(&FINALIZE_SLASHED_SELECTOR);
    out.extend_from_slice(round_id);
    out
}

#[derive(Debug, Error)]
pub enum EvmTxError {
    #[error("HTTP RPC transport error: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("Monad JSON-RPC error: {0}")]
    Rpc(String),
    #[error("invalid hex data: {0}")]
    Hex(String),
    #[error("Monad transaction reverted on-chain: {0}")]
    Reverted(String),
}

/// Monad charges `gas_limit * gas_price` rather than `gas_used`: keep tight `1.1x + 1` headroom.
#[inline]
pub const fn apply_monad_gas_headroom(estimated_gas: u64) -> u64 {
    (estimated_gas.saturating_mul(11)) / 10 + 1
}

/// BN254 Groth16 proof points (`a`, `b`, `c`) for `IMagnetarVerifier.Groth16Proof`.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct EvmGroth16Proof {
    pub a: [[u8; 32]; 2],
    pub b: [[[u8; 32]; 2]; 2],
    pub c: [[u8; 32]; 2],
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MinedMonadReceipt {
    pub tx_hash: String,
    pub block_number: u64,
    pub gas_used: u64,
}

/// ABI-encode `settleEpochCheckpoint(uint64,bytes32,bytes32,bytes32,bytes32,uint64,bytes32,bytes32,(uint256[2],uint256[2][2],uint256[2]))`
pub fn encode_settle_epoch_calldata(
    selector: [u8; 4],
    stmt: &EpochPublicStatement,
    deferred_round_acc: &[u8; 32],
    initial_ram_digest: &[u8; 32],
    proof: &EvmGroth16Proof,
) -> Vec<u8> {
    // 8 scalar/bytes32 words + 8 uint256 words in static struct Groth16Proof = 16 * 32 = 512 bytes + 4B selector
    let mut out = Vec::with_capacity(4 + 16 * 32);
    out.extend_from_slice(&selector);

    let push_u64 = |buf: &mut Vec<u8>, val: u64| {
        let mut word = [0u8; 32];
        word[24..32].copy_from_slice(&val.to_be_bytes());
        buf.extend_from_slice(&word);
    };

    push_u64(&mut out, stmt.epoch_height);
    out.extend_from_slice(&stmt.prev_state_root);
    out.extend_from_slice(&stmt.post_state_root);
    out.extend_from_slice(&stmt.house_vault_root);
    out.extend_from_slice(&stmt.withdrawal_root);
    push_u64(&mut out, stmt.withdrawal_leaf_count);
    out.extend_from_slice(deferred_round_acc);
    out.extend_from_slice(initial_ram_digest);

    // Static tuple Groth16Proof: a[0], a[1], b[0][0], b[0][1], b[1][0], b[1][1], c[0], c[1]
    out.extend_from_slice(&proof.a[0]);
    out.extend_from_slice(&proof.a[1]);
    out.extend_from_slice(&proof.b[0][0]);
    out.extend_from_slice(&proof.b[0][1]);
    out.extend_from_slice(&proof.b[1][0]);
    out.extend_from_slice(&proof.b[1][1]);
    out.extend_from_slice(&proof.c[0]);
    out.extend_from_slice(&proof.c[1]);
    out
}

#[derive(Clone, Debug)]
pub struct MonadTxManager {
    rpc_url: String,
    operator_address: String,
    inbox_address: String,
    http: reqwest::Client,
}

impl MonadTxManager {
    pub fn new(
        rpc_url: impl Into<String>,
        operator_address: impl Into<String>,
        inbox_address: impl Into<String>,
    ) -> Self {
        Self {
            rpc_url: rpc_url.into(),
            operator_address: operator_address.into(),
            inbox_address: inbox_address.into(),
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .unwrap(),
        }
    }

    pub async fn chain_id(&self) -> Result<u64, EvmTxError> {
        let val = self.rpc_call("eth_chainId", json!([])).await?;
        let hex_str = val
            .as_str()
            .ok_or_else(|| EvmTxError::Rpc("non-string chainId".into()))?;
        u64::from_str_radix(hex_str.trim_start_matches("0x"), 16)
            .map_err(|e| EvmTxError::Hex(e.to_string()))
    }

    pub async fn submit_and_wait_receipt(
        &self,
        calldata: &[u8],
    ) -> Result<MinedMonadReceipt, EvmTxError> {
        self.submit_from_with_value(&self.operator_address, 0, calldata)
            .await
    }

    pub async fn submit_from_with_value(
        &self,
        from: &str,
        value_wei: u128,
        calldata: &[u8],
    ) -> Result<MinedMonadReceipt, EvmTxError> {
        let data_hex = format!("0x{}", hex::encode(calldata));
        let mut call_obj = json!({
            "from": from,
            "to": self.inbox_address,
            "data": data_hex,
        });
        if value_wei > 0 {
            call_obj["value"] = json!(format!("0x{value_wei:x}"));
        }
        let est_val = self.rpc_call("eth_estimateGas", json!([call_obj])).await?;
        let est_str = est_val
            .as_str()
            .ok_or_else(|| EvmTxError::Rpc("missing gas estimate".into()))?;
        let est = u64::from_str_radix(est_str.trim_start_matches("0x"), 16)
            .map_err(|e| EvmTxError::Hex(e.to_string()))?;
        let gas_limit = apply_monad_gas_headroom(est);

        let mut tx_obj = json!({
            "from": from,
            "to": self.inbox_address,
            "gas": format!("0x{gas_limit:x}"),
            "data": data_hex,
        });
        if value_wei > 0 {
            tx_obj["value"] = json!(format!("0x{value_wei:x}"));
        }
        let tx_val = self.rpc_call("eth_sendTransaction", json!([tx_obj])).await?;

        let tx_hash = tx_val
            .as_str()
            .map(ToOwned::to_owned)
            .ok_or_else(|| EvmTxError::Rpc("missing tx hash".into()))?;

        for _ in 0..30 {
            let rec = self
                .rpc_call("eth_getTransactionReceipt", json!([tx_hash]))
                .await?;
            if !rec.is_null() {
                let status = rec["status"].as_str().unwrap_or("0x0");
                if status != "0x1" {
                    return Err(EvmTxError::Reverted(tx_hash));
                }
                let blk_hex = rec["blockNumber"].as_str().unwrap_or("0x0");
                let gas_hex = rec["gasUsed"].as_str().unwrap_or("0x0");
                let block_number =
                    u64::from_str_radix(blk_hex.trim_start_matches("0x"), 16).unwrap_or(0);
                let gas_used =
                    u64::from_str_radix(gas_hex.trim_start_matches("0x"), 16).unwrap_or(0);
                return Ok(MinedMonadReceipt {
                    tx_hash,
                    block_number,
                    gas_used,
                });
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        Err(EvmTxError::Rpc(format!("receipt timeout for {tx_hash}")))
    }

    pub async fn block_number(&self) -> Result<u64, EvmTxError> {
        let val = self.rpc_call("eth_blockNumber", json!([])).await?;
        let s = val
            .as_str()
            .ok_or_else(|| EvmTxError::Rpc("non-string blockNumber".into()))?;
        u64::from_str_radix(s.trim_start_matches("0x"), 16)
            .map_err(|e| EvmTxError::Hex(e.to_string()))
    }

    /// Advance local Anvil Monad devnet blocks to verify `CHALLENGE_WINDOW_BLOCKS` timeout slashing.
    pub async fn mine_blocks(&self, count: u64) -> Result<(), EvmTxError> {
        let _ = self
            .rpc_call("anvil_mine", json!([format!("0x{count:x}")]))
            .await?;
        Ok(())
    }

    async fn eth_call_u128(&self, selector: [u8; 4]) -> Result<u128, EvmTxError> {
        let val = self
            .rpc_call(
                "eth_call",
                json!([{"to": self.inbox_address, "data": format!("0x{}", hex::encode(selector))}, "latest"]),
            )
            .await?;
        let s = val.as_str().unwrap_or("0x0").trim_start_matches("0x");
        if s.is_empty() {
            return Ok(0);
        }
        let padded = format!("{s:0>64}");
        let low = &padded[padded.len() - 32..];
        u128::from_str_radix(low, 16).map_err(|e| EvmTxError::Hex(e.to_string()))
    }

    pub async fn read_inbox_challenge_stats(&self) -> Result<InboxChallengeStats, EvmTxError> {
        let block_number = self.block_number().await?;
        let operator_bond_wei = self.eth_call_u128(OPERATOR_BOND_SELECTOR).await?;
        let reserved_bond_wei = self.eth_call_u128(RESERVED_BOND_SELECTOR).await?;
        let slashed_penalty_pool_wei = self.eth_call_u128(SLASHED_PENALTY_POOL_SELECTOR).await?;
        let challenge_window_blocks = self.eth_call_u128(CHALLENGE_WINDOW_SELECTOR).await? as u64;
        let paused = self.eth_call_u128(PAUSED_SELECTOR).await? != 0;
        Ok(InboxChallengeStats {
            block_number,
            operator_bond_wei,
            reserved_bond_wei,
            slashed_penalty_pool_wei,
            challenge_window_blocks,
            paused,
        })
    }

    pub fn inbox_address(&self) -> &str {
        &self.inbox_address
    }

    async fn rpc_call(
        &self,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, EvmTxError> {
        let resp: serde_json::Value = self
            .http
            .post(&self.rpc_url)
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": method,
                "params": params,
            }))
            .send()
            .await?
            .json()
            .await?;
        if let Some(err) = resp.get("error") {
            return Err(EvmTxError::Rpc(err.to_string()));
        }
        Ok(resp["result"].clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monad_headroom_and_calldata_layout_are_exact() {
        assert_eq!(apply_monad_gas_headroom(200_000), 220_001);
        let stmt = EpochPublicStatement {
            chain_id: 10143,
            epoch_height: 7,
            prev_state_root: [0x11; 32],
            post_state_root: [0x22; 32],
            house_vault_root: [0x33; 32],
            withdrawal_root: [0x44; 32],
            withdrawal_leaf_count: 3,
        };
        let calldata = encode_settle_epoch_calldata(
            SETTLE_EPOCH_SELECTOR,
            &stmt,
            &[0x66; 32],
            &[0x55; 32],
            &EvmGroth16Proof::default(),
        );
        assert_eq!(calldata.len(), 4 + 16 * 32);
        assert_eq!(&calldata[0..4], &SETTLE_EPOCH_SELECTOR);
        assert_eq!(calldata[4 + 31], 7);
    }
}
