//! 金向量常量与解析函数 —— 由 `cargo run -p groth16-wrap --bin gen-sol` 生成。
//!
//! 金向量 = 固定种子 trusted setup + 真实生产出证腿公开段的 Groth16 证明；
//! 重跑 gen-sol 输出字节级一致。消费方：zchain contracts/monad
//! 的 Groth16Verifier.sol / WrapGoldenVector.sol / WrapSettle.t.sol。
//!
//! 语料出处：proving-tool/prove-batch.sh K=4（2026-10-12）阶段 B 公开内存的
//! 手 0 段 —— 九人桌迁移后的批程序段，非"形状相似的构造值"。
//!
//! trusted setup 口径：固定种子单方仪式（测试网口径；主网需 MPC ceremony）。

use crate::felt::{felt_from_hex, felt_to_fr, felt_to_hex, fq_from_hex};
use crate::wrap_circuit::{WrapStatement, WrapWitness, HAND_BINDING_INDEX};

/// 金向量语句 program_hash（批量终证腿程序 settlement_batch_private 的钉扎哈希，
/// 与 fact-verify::PINNED_BATCH_PROGRAM_HASH 同值）。
pub const GOLDEN_PROGRAM_HASH: &str = "0x03977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d";
/// 金向量语句 hand_binding（= GOLDEN_OUTPUT[HAND_BINDING_INDEX]，真实手段槽位 5）。
pub const GOLDEN_HAND_BINDING: &str = "0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a2";
/// 金向量语句 fact（= poseidon_hash_many(program_hash ‖ output)，宿主重算自证；
/// 与 prove-batch manifest 的手 0 fact 同值，见 wrap_circuit 模块测试）。
pub const GOLDEN_FACT: &str = "0x0341290832453562fd7fc8366174dab03fa2489eb8ed6b930c3eca7bdc6b1d73";
/// 金向量见证：完整公开内存段（17 felts，长度前缀 16 + 16 felt 返回数组）。
pub const GOLDEN_OUTPUT: [&str; 17] = ["0x10", "0x5350324d5f4f4b", "0x1", "0x1767a0cc9816b84a36293d3aab49bd5c1b5a70cda2a29237190662311f1792f", "0x2", "0x755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a2", "0x4336170113ca18179aa81122a40fbed44e5742d47324387fc31f023ff992557", "0x0", "0x0", "0x0", "0x0", "0x0", "0x0", "0x0", "0x0", "0xf4240", "0x6976faf52111d6942ddc5a1c8d99d78ebbe625993eb5db7a183638c74b1f94f"];

/// VK alpha（G1, [x, y]）。
pub const GOLDEN_VK_ALPHA_G1: [&str; 2] = ["0x229a9bba3e2ec298421ee522cbe43bf85c7a6520cff8040932df6fd00ec91299", "0x089b02f449d88577eb97bb1de2cd706d6bce159d305eeedc2f120fd59d627e87"];
/// VK beta（G2，ark 顺序 [[x.c0, x.c1], [y.c0, y.c1]]）。
pub const GOLDEN_VK_BETA_G2: [[&str; 2]; 2] = [["0x054a5c7f2ef53a63c982f9e0a8789c4195006760dade42c87b22038cb22454a9", "0x2db156a56688e73d697c5c955e0f4feae0244debd46583b3f4cc89239208cc04"], ["0x26fe1e63176ef4a7cf8562cd980f05d1e992b9cbf28eb5d20d3dfe9ea202e329", "0x11dd77b7501816361b5dc528314f0864c9fcc5903f10ee11186bacba8076f5f4"]];
/// VK gamma（G2，ark 顺序）。
pub const GOLDEN_VK_GAMMA_G2: [[&str; 2]; 2] = [["0x2a2df1e80152bbfd96b18e8f534016216a0b16234fdb85b9136f4137be794473", "0x13bfc874545c7adc450a1e087d17c9942f775be5dc2b7d5089f88d91def4e896"], ["0x2b55caf98584b2394b1d0aa560ebd002e6a17539c02aca49a5077995f9983ec5", "0x0801fa0f37bc3786fdd4c903d1c5ae2627dd39b558ee9c6951659562e372a2a4"]];
/// VK delta（G2，ark 顺序）。
pub const GOLDEN_VK_DELTA_G2: [[&str; 2]; 2] = [["0x215f18a3fcb939e8da53b1f187c4b38efa235317188d10c9a125838ecb2b1d82", "0x19d65d0aac55a4e7ae9d7351fb909bb9de7a691756df9688f83e86e18f80f63b"], ["0x2b323d1aed273d1989498e5bf97154fe33368339f86992b3fd4408f393210df1", "0x17cc0c58b35060ee50d78791138f0a395fb438af9d4b586c86db2e95b64bcc43"]];
/// VK IC（gamma_abc_g1，4 点 = 常量项 + 3 公开输入系数）。
pub const GOLDEN_VK_IC_G1: [[&str; 2]; 4] = [["0x26bd26148388e1ce8aa3b01af82681d7a7852c055586fba4f56061e35184bc81", "0x05504214f2c603502f2a22ee79a9f96c79cc2977578176c118ac12645bb9f30b"], ["0x21ff163864342ec8d86bb3975dee311c19159cb6ad80d8b0ca056a77a493ec96", "0x06f8178b2b05897a651e297f413baf66152a7f3b44a3924fd800e489b4bf2bd4"], ["0x2c4c9e8c6e4b9d9c7124b727e0b9d98c0233851652e4b1a797b220a0ca3d45ef", "0x1a00bba5907599b893be5d77d019d268488d6b064e96264b8883fa2185f838e4"], ["0x14be29072d50bf9553660978b815d84861af1caa72c287e1134901bd9dd3a91b", "0x2626411bf93262b590e8d27e29d7405c5743fed8439634e2d8fde70a76c7a2dd"]];

/// 金向量证明 A（G1）。
pub const GOLDEN_PROOF_A: [&str; 2] = ["0x2535917cca5efc65a960b3fc5541f6cac864eb951f89d6afb6642a8300c3b663", "0x01006a014baa3ef958b187721ed3936577981994a5006f0bb4fcc2fe1bdff4ec"];
/// 金向量证明 B（G2，ark 顺序；EVM/calldata 顺序见 ProofJson::b_evm）。
pub const GOLDEN_PROOF_B: [[&str; 2]; 2] = [["0x273bf78786710ac12653e233ad2be4c90ad14a6db95f8085cf367215ae99bc65", "0x0ee26bec91f006b2d0beedbb29b05b9a06ddfc7bb8206ad72d137fd360e60e9d"], ["0x20db004e08ef1a318486a0de1f047f5a6c09abfaa5554dd9cb632bde71aaf043", "0x1203a0fa3a270b5ac28d1c7b0216a82d09d8d2abd1b651b4d78dbf5814f965f1"]];
/// 金向量证明 C（G1）。
pub const GOLDEN_PROOF_C: [&str; 2] = ["0x11c131f9573dd11558ffba7830efacaf97f7de3129ea485829b03c4667883939", "0x2ae5199b24d84df9c3bcd0f8325741e290c2aab71cdfdb81dddbcd822e4d95a8"];

/// 金向量见证。
///
/// # Errors
/// 常量非法（生成器保证不发生）。
pub fn golden_witness() -> anyhow::Result<WrapWitness> {
    let output = GOLDEN_OUTPUT.iter().map(|h| felt_from_hex(h)).collect::<anyhow::Result<Vec<_>>>()?;
    Ok(WrapWitness { output })
}

/// 金向量语句（fact 宿主重算并对照常量，双保险）。
///
/// # Errors
/// 常量非法或事实不符（不该发生）。
pub fn golden_statement() -> anyhow::Result<WrapStatement> {
    let program_hash = felt_from_hex(GOLDEN_PROGRAM_HASH)?;
    let witness = golden_witness()?;
    witness.validate().map_err(|e| anyhow::anyhow!("{e}"))?;
    anyhow::ensure!(
        felt_to_hex(&witness.output[HAND_BINDING_INDEX]) == GOLDEN_HAND_BINDING,
        "GOLDEN_HAND_BINDING 常量与手段槽位 {HAND_BINDING_INDEX} 不符"
    );
    let fact = witness.expected_fact(&program_hash);
    anyhow::ensure!(felt_to_hex(&fact) == GOLDEN_FACT, "GOLDEN_FACT 常量与重算不符");
    Ok(WrapStatement {
        program_hash: felt_to_fr(&program_hash),
        hand_binding: felt_to_fr(&felt_from_hex(GOLDEN_HAND_BINDING)?),
        fact: felt_to_fr(&fact),
    })
}

fn g1(p: &[&str; 2]) -> anyhow::Result<ark_bn254::G1Affine> {
    Ok(ark_bn254::G1Affine::new(fq_from_hex(p[0])?, fq_from_hex(p[1])?))
}
fn g2(p: &[[&str; 2]; 2]) -> anyhow::Result<ark_bn254::G2Affine> {
    Ok(ark_bn254::G2Affine::new(
        ark_bn254::Fq2::new(fq_from_hex(p[0][0])?, fq_from_hex(p[0][1])?),
        ark_bn254::Fq2::new(fq_from_hex(p[1][0])?, fq_from_hex(p[1][1])?),
    ))
}

/// 金向量 verifying key。
///
/// # Errors
/// 常量非法（不该发生）。
pub fn golden_verifying_key() -> anyhow::Result<ark_groth16::VerifyingKey<ark_bn254::Bn254>> {
    Ok(ark_groth16::VerifyingKey {
        alpha_g1: g1(&GOLDEN_VK_ALPHA_G1)?,
        beta_g2: g2(&GOLDEN_VK_BETA_G2)?,
        gamma_g2: g2(&GOLDEN_VK_GAMMA_G2)?,
        delta_g2: g2(&GOLDEN_VK_DELTA_G2)?,
        gamma_abc_g1: GOLDEN_VK_IC_G1.iter().map(g1).collect::<anyhow::Result<Vec<_>>>()?,
    })
}

/// 金向量证明。
///
/// # Errors
/// 常量非法（不该发生）。
pub fn golden_proof() -> anyhow::Result<ark_groth16::Proof<ark_bn254::Bn254>> {
    Ok(ark_groth16::Proof {
        a: g1(&GOLDEN_PROOF_A)?,
        b: g2(&GOLDEN_PROOF_B)?,
        c: g1(&GOLDEN_PROOF_C)?,
    })
}
