#![no_std]
#![no_main]

extern crate alloc;

use magnetar_guest::{entrypoint, io, precompile};
use proofplay_core::{verify_and_build_round_statement, RoundWitness};

entrypoint!(main);

fn main() {
    let witness = RoundWitness {
        domain: io::read_u64(),
        game_code: io::read_u64(),
        server_seed: io::read_fixed::<32>(),
        committed_seed_hash: io::read_fixed::<32>(),
        client_seed_digest: io::read_fixed::<32>(),
        nonce: io::read_u64(),
        wager_micro: io::read_u64(),
        payout_micro: io::read_u64(),
        house_vault_micro: io::read_u64(),
        extra_transcript_digest: io::read_fixed::<32>(),
    };

    let (_stmt, digest) = verify_and_build_round_statement(precompile::sha256, &witness)
        .expect("round ZK verification failed");

    io::commit_digest(&digest);
}
