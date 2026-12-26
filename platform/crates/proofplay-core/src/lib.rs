#![no_std]

//! `#![no_std]` deterministic game & rollup state transition primitives shared byte-for-byte
//! between the host sequencer, MagnetarVM RV64IM guests, and Monad Solidity contracts.

/// Domain tags for unified round proving (`guest-round`)
pub const DOMAIN_ORIGINALS: u64 = 1;
pub const DOMAIN_CARDS: u64 = 2;
pub const DOMAIN_FUTURES: u64 = 3;
pub const DOMAIN_VAULT: u64 = 4;

/// Kelly single-round maximum net payout ratio: 1.50% = 150 bps of House Vault TVL.
pub const KELLY_MAX_BPS: u128 = 150;
pub const BPS_DENOM: u128 = 10_000;

/// Domain tag matching `L1Outbox.sol` (`_domain()`).
pub const WITHDRAWAL_ROOT_DOMAIN: &[u8; 31] = b"zchain.vault.withdrawal_root.v1";

/// Compute HMAC-SHA256 using any caller-provided SHA-256 function (so MagnetarVM guests
/// use hardware-accelerated `SYS_SHA256_COMPRESS` and hosts use `sha2::Sha256`).
pub fn hmac_sha256<F>(sha256_fn: F, key: &[u8; 32], message: &[u8]) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut i_key_pad = [0x36u8; 64];
    let mut o_key_pad = [0x5cu8; 64];
    for idx in 0..32 {
        i_key_pad[idx] ^= key[idx];
        o_key_pad[idx] ^= key[idx];
    }

    let mut inner_buf = [0u8; 192];
    let msg_take = message.len().min(128);
    inner_buf[..64].copy_from_slice(&i_key_pad);
    inner_buf[64..64 + msg_take].copy_from_slice(&message[..msg_take]);
    let inner_hash = sha256_fn(&inner_buf[..64 + msg_take]);

    let mut outer_buf = [0u8; 96];
    outer_buf[..64].copy_from_slice(&o_key_pad);
    outer_buf[64..96].copy_from_slice(&inner_hash);
    sha256_fn(&outer_buf)
}

/// Witness passed via `SYS_HINT` to `guest-round` (scaled in micro-MON = 1e-6 MON).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RoundWitness {
    pub domain: u64,
    pub game_code: u64,
    pub server_seed: [u8; 32],
    pub committed_seed_hash: [u8; 32],
    pub client_seed_digest: [u8; 32],
    pub nonce: u64,
    pub wager_micro: u64,
    pub payout_micro: u64,
    pub house_vault_micro: u64,
    pub extra_transcript_digest: [u8; 32],
}

/// Public statement committed to `SYS_COMMIT` by `guest-round`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RoundPublicStatement {
    pub domain: u64,
    pub game_code: u64,
    pub committed_seed_hash: [u8; 32],
    pub client_seed_digest: [u8; 32],
    pub nonce: u64,
    pub wager_micro: u64,
    pub payout_micro: u64,
    pub vrf_output: [u8; 32],
    pub extra_transcript_digest: [u8; 32],
}

impl RoundPublicStatement {
    pub fn to_canonical_bytes(&self) -> [u8; 186] {
        let mut out = [0u8; 186];
        out[0..18].copy_from_slice(b"proofplay.round.v1");
        out[18..26].copy_from_slice(&self.domain.to_le_bytes());
        out[26..34].copy_from_slice(&self.game_code.to_le_bytes());
        out[34..66].copy_from_slice(&self.committed_seed_hash);
        out[66..98].copy_from_slice(&self.client_seed_digest);
        out[98..106].copy_from_slice(&self.nonce.to_le_bytes());
        out[106..114].copy_from_slice(&self.wager_micro.to_le_bytes());
        out[114..122].copy_from_slice(&self.payout_micro.to_le_bytes());
        out[122..154].copy_from_slice(&self.vrf_output);
        out[154..186].copy_from_slice(&self.extra_transcript_digest);
        out
    }
}

/// Deterministically verify active seed commitment, VRF derivation, and Kelly Vault risk bound.
pub fn verify_and_build_round_statement<F>(
    sha256_fn: F,
    w: &RoundWitness,
) -> Result<(RoundPublicStatement, [u8; 32]), &'static str>
where
    F: Fn(&[u8]) -> [u8; 32] + Copy,
{
    let actual_seed_hash = sha256_fn(&w.server_seed);
    if actual_seed_hash != w.committed_seed_hash {
        return Err("server_seed SHA-256 commitment mismatch");
    }

    if (w.domain == DOMAIN_ORIGINALS || w.domain == DOMAIN_FUTURES) && w.payout_micro > w.wager_micro
    {
        let net_win = (w.payout_micro - w.wager_micro) as u128;
        let max_kelly =
            ((w.house_vault_micro as u128) * KELLY_MAX_BPS / BPS_DENOM).max(10_000_000);
        if net_win > max_kelly {
            return Err("net payout exceeds 1.5% House Vault Kelly circuit cap");
        }
    }

    let mut msg = [0u8; 56];
    msg[0..8].copy_from_slice(&w.domain.to_le_bytes());
    msg[8..16].copy_from_slice(&w.game_code.to_le_bytes());
    msg[16..48].copy_from_slice(&w.client_seed_digest);
    msg[48..56].copy_from_slice(&w.nonce.to_le_bytes());
    let vrf_output = hmac_sha256(sha256_fn, &w.server_seed, &msg);

    let stmt = RoundPublicStatement {
        domain: w.domain,
        game_code: w.game_code,
        committed_seed_hash: w.committed_seed_hash,
        client_seed_digest: w.client_seed_digest,
        nonce: w.nonce,
        wager_micro: w.wager_micro,
        payout_micro: w.payout_micro,
        vrf_output,
        extra_transcript_digest: w.extra_transcript_digest,
    };
    let digest = sha256_fn(&stmt.to_canonical_bytes());
    Ok((stmt, digest))
}

/// Byte-exact mirror of `L1Outbox.WithdrawalLeaf` (113-byte Borsh packed payload).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WithdrawalLeafSpec {
    pub request_id: [u8; 32],
    /// Low 20 bytes `[12..32]` hold the EVM recipient address (`uint160(uint256(externalRecipient))`).
    pub external_recipient: [u8; 32],
    /// `1 = TAG_REAL_NATIVE` (MON), `3 = USDT`, `4 = USDC`.
    pub asset_tag: u8,
    /// Payout amount in `L1Outbox.claim` native units (wei when `u64` fits, e.g. up to ~18.44 MON per leaf, or scaled).
    pub amount: u64,
    pub burned_note_commitment: [u8; 32],
    pub checkpoint_height: u64,
}

impl WithdrawalLeafSpec {
    pub fn from_evm_recipient(
        request_id: [u8; 32],
        recipient_20: &[u8; 20],
        asset_tag: u8,
        amount: u64,
        burned_note_commitment: [u8; 32],
        checkpoint_height: u64,
    ) -> Self {
        let mut ext = [0u8; 32];
        ext[12..32].copy_from_slice(recipient_20);
        Self {
            request_id,
            external_recipient: ext,
            asset_tag,
            amount,
            burned_note_commitment,
            checkpoint_height,
        }
    }
}

/// Matches `L1Outbox._leafHash`: `sha256("zchain.vault.withdrawal_root.v1" || 0x00 || borsh(113B))`
pub fn hash_withdrawal_leaf<F>(sha256_fn: F, leaf: &WithdrawalLeafSpec) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut buf = [0u8; 31 + 1 + 113];
    buf[0..31].copy_from_slice(WITHDRAWAL_ROOT_DOMAIN);
    buf[31] = 0x00;
    buf[32..64].copy_from_slice(&leaf.request_id);
    buf[64..96].copy_from_slice(&leaf.external_recipient);
    buf[96] = leaf.asset_tag;
    buf[97..105].copy_from_slice(&leaf.amount.to_le_bytes());
    buf[105..137].copy_from_slice(&leaf.burned_note_commitment);
    buf[137..145].copy_from_slice(&leaf.checkpoint_height.to_le_bytes());
    sha256_fn(&buf)
}

/// Matches `L1Outbox.emptyLeafHash()`: `sha256("zchain.vault.withdrawal_root.v1" || 0x00)`
pub fn hash_empty_withdrawal_leaf<F>(sha256_fn: F) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut buf = [0u8; 32];
    buf[0..31].copy_from_slice(WITHDRAWAL_ROOT_DOMAIN);
    buf[31] = 0x00;
    sha256_fn(&buf)
}

/// Matches `L1Outbox._internalHash`: `sha256("zchain.vault.withdrawal_root.v1" || 0x01 || l || r)`
pub fn hash_withdrawal_internal<F>(sha256_fn: F, left: &[u8; 32], right: &[u8; 32]) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut buf = [0u8; 31 + 1 + 64];
    buf[0..31].copy_from_slice(WITHDRAWAL_ROOT_DOMAIN);
    buf[31] = 0x01;
    buf[32..64].copy_from_slice(left);
    buf[64..96].copy_from_slice(right);
    sha256_fn(&buf)
}

/// Matches `L1Outbox.digestOf`: `sha256("zchain.vault.withdrawal_root.v1" || 0x02 || height_be64 || count_be64 || root)`
pub fn hash_withdrawal_root_digest<F>(
    sha256_fn: F,
    l2_height: u64,
    leaf_count: u64,
    root: &[u8; 32],
) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut buf = [0u8; 31 + 1 + 8 + 8 + 32];
    buf[0..31].copy_from_slice(WITHDRAWAL_ROOT_DOMAIN);
    buf[31] = 0x02;
    buf[32..40].copy_from_slice(&l2_height.to_be_bytes());
    buf[40..48].copy_from_slice(&leaf_count.to_be_bytes());
    buf[48..80].copy_from_slice(root);
    sha256_fn(&buf)
}

/// Canonical Epoch Rollup Public Statement matching `ProofPlayInbox.sol`:
/// `sha256(abi.encodePacked("proofplay.epoch.v1", uint64(chainId), uint64(epochHeight), prevStateRoot, postStateRoot, houseVaultRoot, withdrawalRoot, uint64(withdrawalLeafCount)))`
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EpochPublicStatement {
    pub chain_id: u64,
    pub epoch_height: u64,
    pub prev_state_root: [u8; 32],
    pub post_state_root: [u8; 32],
    pub house_vault_root: [u8; 32],
    pub withdrawal_root: [u8; 32],
    pub withdrawal_leaf_count: u64,
}

impl EpochPublicStatement {
    pub fn to_solidity_packed_bytes(&self) -> [u8; 170] {
        let mut buf = [0u8; 170];
        buf[0..18].copy_from_slice(b"proofplay.epoch.v1");
        buf[18..26].copy_from_slice(&self.chain_id.to_be_bytes());
        buf[26..34].copy_from_slice(&self.epoch_height.to_be_bytes());
        buf[34..66].copy_from_slice(&self.prev_state_root);
        buf[66..98].copy_from_slice(&self.post_state_root);
        buf[98..130].copy_from_slice(&self.house_vault_root);
        buf[130..162].copy_from_slice(&self.withdrawal_root);
        buf[162..170].copy_from_slice(&self.withdrawal_leaf_count.to_be_bytes());
        buf
    }

    pub fn digest<F>(&self, sha256_fn: F) -> [u8; 32]
    where
        F: Fn(&[u8]) -> [u8; 32],
    {
        sha256_fn(&self.to_solidity_packed_bytes())
    }
}

/// RFC-6962 domain-separated SHA-256 account balance leaf (`0x00 || account_20B || balance_u64_le`)
pub fn hash_account_leaf<F>(sha256_fn: F, account: &[u8; 20], balance_micro: u64) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut preimage = [0u8; 47];
    preimage[0..18].copy_from_slice(b"proofplay.state.v1");
    preimage[18] = 0x00;
    preimage[19..39].copy_from_slice(account);
    preimage[39..47].copy_from_slice(&balance_micro.to_le_bytes());
    sha256_fn(&preimage)
}

/// RFC-6962 domain-separated SHA-256 internal Merkle node (`0x01 || left || right`)
pub fn hash_state_node<F>(sha256_fn: F, left: &[u8; 32], right: &[u8; 32]) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut preimage = [0u8; 83];
    preimage[0..18].copy_from_slice(b"proofplay.state.v1");
    preimage[18] = 0x01;
    preimage[19..51].copy_from_slice(left);
    preimage[51..83].copy_from_slice(right);
    sha256_fn(&preimage)
}

/// House Vault & Protocol Treasury state commitment (`proofplay.vault.v1 || vault_tvl || treasury || burned_pplay`)
pub fn hash_house_vault_state<F>(
    sha256_fn: F,
    vault_tvl_micro: u64,
    protocol_treasury_micro: u64,
    pplay_burned_micro: u64,
) -> [u8; 32]
where
    F: Fn(&[u8]) -> [u8; 32],
{
    let mut buf = [0u8; 42];
    buf[0..18].copy_from_slice(b"proofplay.vault.v1");
    buf[18..26].copy_from_slice(&vault_tvl_micro.to_le_bytes());
    buf[26..34].copy_from_slice(&protocol_treasury_micro.to_le_bytes());
    buf[34..42].copy_from_slice(&pplay_burned_micro.to_le_bytes());
    sha256_fn(&buf)
}

/// Round kinds matching `ProofPlayInbox.RoundKind` on Monad.
pub const ROUND_KIND_SINGLE_SHOT: u64 = 0;
pub const ROUND_KIND_MENTAL_MINES: u64 = 1;

/// Exact combinatorial Mines multiplier in basis points (10_000 = 1.00x) with 1% house edge (0.99),
/// matching `web/src/lib/cryptoEngine.ts::computeMinesMultiplier`.
pub fn compute_mines_multiplier_bps(mine_count: u64, safe_revealed: u64) -> u64 {
    if safe_revealed == 0 {
        return 10_000;
    }
    if mine_count >= 25 || safe_revealed > 25 - mine_count {
        return 0;
    }
    let mut num: u128 = 9_900;
    let mut den: u128 = 1;
    let mut i: u64 = 0;
    while i < safe_revealed {
        num = num.saturating_mul((25 - i) as u128);
        den = den.saturating_mul((25 - mine_count - i) as u128);
        i += 1;
    }
    (num / den) as u64
}

/// Canonical Anti-Abort Challenge Public Statement matching `ProofPlayInbox.computeChallengePublicOutputsDigest`:
/// `sha256(abi.encodePacked("proofplay.challenge.v1", uint64(chainId), roundId, ticketHash, evidenceHash, uint256(provenPayoutWei), uint8(challengerFraudulent ? 1 : 0)))`
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ChallengePublicStatement {
    pub chain_id: u64,
    pub round_id: [u8; 32],
    pub ticket_hash: [u8; 32],
    pub evidence_hash: [u8; 32],
    pub proven_payout_wei_be: [u8; 32],
    pub challenger_fraudulent: u8,
}

impl ChallengePublicStatement {
    pub fn to_solidity_packed_bytes(&self) -> [u8; 159] {
        let mut buf = [0u8; 159];
        buf[0..22].copy_from_slice(b"proofplay.challenge.v1");
        buf[22..30].copy_from_slice(&self.chain_id.to_be_bytes());
        buf[30..62].copy_from_slice(&self.round_id);
        buf[62..94].copy_from_slice(&self.ticket_hash);
        buf[94..126].copy_from_slice(&self.evidence_hash);
        buf[126..158].copy_from_slice(&self.proven_payout_wei_be);
        buf[158] = if self.challenger_fraudulent != 0 { 1 } else { 0 };
        buf
    }

    pub fn digest<F>(&self, sha256_fn: F) -> [u8; 32]
    where
        F: Fn(&[u8]) -> [u8; 32],
    {
        sha256_fn(&self.to_solidity_packed_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mines_multiplier_and_challenge_packing_match_spec() {
        assert_eq!(compute_mines_multiplier_bps(5, 0), 10_000);
        // 5 mines, 1 safe gem: 0.99 * 25 / 20 = 1.2375 -> 12375 bps
        assert_eq!(compute_mines_multiplier_bps(5, 1), 12_375);
        // 5 mines, 2 safe gems: 0.99 * 25*24 / (20*19) = 1.563157... -> 15631 bps
        assert_eq!(compute_mines_multiplier_bps(5, 2), 15_631);
        assert_eq!(compute_mines_multiplier_bps(5, 21), 0);

        let stmt = ChallengePublicStatement {
            chain_id: 10143,
            round_id: [0x11; 32],
            ticket_hash: [0x22; 32],
            evidence_hash: [0x33; 32],
            proven_payout_wei_be: [0x00; 32],
            challenger_fraudulent: 1,
        };
        let packed = stmt.to_solidity_packed_bytes();
        assert_eq!(packed.len(), 159);
        assert_eq!(&packed[0..22], b"proofplay.challenge.v1");
        assert_eq!(u64::from_be_bytes(packed[22..30].try_into().unwrap()), 10143);
        assert_eq!(packed[158], 1);
    }
}
