#![no_std]
#![no_main]

extern crate alloc;

use alloc::vec::Vec;
use magnetar_guest::{entrypoint, io, precompile};
use proofplay_core::{
    hash_account_leaf, hash_empty_withdrawal_leaf, hash_house_vault_state, hash_state_node,
    hash_withdrawal_internal, hash_withdrawal_leaf, EpochPublicStatement, WithdrawalLeafSpec,
};

entrypoint!(main);

fn compute_merkle_root(accounts: &[([u8; 20], u64)]) -> [u8; 32] {
    if accounts.is_empty() {
        return [0u8; 32];
    }
    let mut layer: Vec<[u8; 32]> = accounts
        .iter()
        .map(|(addr, bal)| hash_account_leaf(precompile::sha256, addr, *bal))
        .collect();
    while layer.len() > 1 {
        let mut next = Vec::with_capacity(layer.len().div_ceil(2));
        let mut i = 0;
        while i < layer.len() {
            if i + 1 < layer.len() {
                next.push(hash_state_node(precompile::sha256, &layer[i], &layer[i + 1]));
            } else {
                next.push(layer[i]);
            }
            i += 2;
        }
        layer = next;
    }
    layer[0]
}

/// Exact power-of-two padded RFC-6962 SHA-256 withdrawal Merkle root matching `L1Outbox.sol`.
fn compute_withdrawal_root(leaves: &[WithdrawalLeafSpec]) -> [u8; 32] {
    if leaves.is_empty() {
        return [0u8; 32];
    }
    let target_len = leaves.len().next_power_of_two();
    let empty_hash = hash_empty_withdrawal_leaf(precompile::sha256);
    let mut layer = Vec::with_capacity(target_len);
    for lf in leaves {
        layer.push(hash_withdrawal_leaf(precompile::sha256, lf));
    }
    while layer.len() < target_len {
        layer.push(empty_hash);
    }
    while layer.len() > 1 {
        let mut next = Vec::with_capacity(layer.len() / 2);
        let mut i = 0;
        while i < layer.len() {
            next.push(hash_withdrawal_internal(
                precompile::sha256,
                &layer[i],
                &layer[i + 1],
            ));
            i += 2;
        }
        layer = next;
    }
    layer[0]
}

fn main() {
    let chain_id = io::read_u64();
    let epoch_height = io::read_u64();
    let num_accounts = io::read_u64() as usize;

    let mut accounts: Vec<([u8; 20], u64)> = Vec::with_capacity(num_accounts);
    let mut players_before: u128 = 0;
    for _ in 0..num_accounts {
        let addr = io::read_fixed::<20>();
        let bal = io::read_u64();
        players_before += bal as u128;
        accounts.push((addr, bal));
    }

    let mut vault_tvl = io::read_u64();
    let mut treasury = io::read_u64();
    let mut pplay_burned = io::read_u64();
    let net_deposits = io::read_u64();
    let net_withdrawals = io::read_u64();

    // Read actual withdrawal leaves and compute exact L1Outbox withdrawalRoot in-circuit
    let withdrawal_leaf_count = io::read_u64();
    let mut withdrawal_leaves = Vec::with_capacity(withdrawal_leaf_count as usize);
    for _ in 0..withdrawal_leaf_count {
        let request_id = io::read_fixed::<32>();
        let external_recipient = io::read_fixed::<32>();
        let asset_tag = io::read_u64() as u8;
        let amount = io::read_u64();
        let burned_note_commitment = io::read_fixed::<32>();
        let checkpoint_height = io::read_u64();
        assert_eq!(checkpoint_height, epoch_height, "withdrawal height mismatch");
        withdrawal_leaves.push(WithdrawalLeafSpec {
            request_id,
            external_recipient,
            asset_tag,
            amount,
            burned_note_commitment,
            checkpoint_height,
        });
    }
    let withdrawal_root = compute_withdrawal_root(&withdrawal_leaves);

    let total_before =
        players_before + (vault_tvl as u128) + (treasury as u128) + (net_deposits as u128);

    let prev_state_root = compute_merkle_root(&accounts);

    // Apply N game settlements & fee splits
    let delta_count = io::read_u64() as usize;
    for _ in 0..delta_count {
        let idx = io::read_u64() as usize;
        let wager = io::read_u64();
        let payout = io::read_u64();
        let fee_to_treasury = io::read_u64();
        let pplay_burn_inc = io::read_u64();

        assert!(idx < num_accounts, "account index OOB");
        assert!(accounts[idx].1 >= wager, "insufficient player balance");

        accounts[idx].1 = accounts[idx].1 - wager + payout;
        let total_in = (vault_tvl as u128) + (wager as u128);
        let total_out = (payout as u128) + (fee_to_treasury as u128);
        assert!(total_in >= total_out, "house vault insolvency");
        vault_tvl = (total_in - total_out) as u64;
        treasury = treasury.checked_add(fee_to_treasury).expect("treasury overflow");
        pplay_burned = pplay_burned.wrapping_add(pplay_burn_inc);
    }

    if net_deposits > 0 && !accounts.is_empty() {
        accounts[0].1 = accounts[0].1.checked_add(net_deposits).expect("deposit overflow");
    }
    if net_withdrawals > 0 && !accounts.is_empty() {
        assert!(accounts[0].1 >= net_withdrawals, "withdrawal exceeds balance");
        accounts[0].1 -= net_withdrawals;
    }

    let players_after: u128 = accounts.iter().map(|(_, b)| *b as u128).sum();
    let total_after =
        players_after + (vault_tvl as u128) + (treasury as u128) + (net_withdrawals as u128);
    assert_eq!(total_before, total_after, "global balance conservation violated");

    // In-guest recursive proof composition: bind every inner `guest-round` 120-bit ZK proof
    // via `SYS_VERIFY_DEFERRED` (`SHA256("magnetar-deferred-v1" || prev || vk_digest || pub_io)`).
    let inner_proof_count = io::read_u64() as usize;
    for _ in 0..inner_proof_count {
        let inner_vk_digest = io::read_fixed::<32>();
        let inner_pub_io = io::read_fixed::<32>();
        io::verify_deferred(&inner_vk_digest, &inner_pub_io);
    }

    let post_state_root = compute_merkle_root(&accounts);
    let house_vault_root =
        hash_house_vault_state(precompile::sha256, vault_tvl, treasury, pplay_burned);

    let stmt = EpochPublicStatement {
        chain_id,
        epoch_height,
        prev_state_root,
        post_state_root,
        house_vault_root,
        withdrawal_root,
        withdrawal_leaf_count,
    };
    let epoch_digest = stmt.digest(precompile::sha256);

    if inner_proof_count > 0 {
        io::commit_composed(&epoch_digest);
    } else {
        io::commit_digest(&epoch_digest);
    }
}
