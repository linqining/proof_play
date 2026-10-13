//! 端到端 roundtrip：真实形状语句 → seeded setup → Groth16 证明 → 本地验证；
//! 负例（错 fact / 错 hand_binding / 金向量语句篡改）必须验证失败。
//!
//! trusted setup 说明见 lib.rs 模块注释（固定种子单方仪式，测试网口径）。

use groth16_wrap::batch_circuit::{BatchCircuit, BatchHand};
use groth16_wrap::felt::{felt_from_hex, felt_to_fr};
use groth16_wrap::wrap_circuit::{
    WrapCircuit, WrapStatement, WrapWitness, OUTPUT_LEN, SEGMENT_LEN, SEGMENT_MAGIC,
};
use ark_relations::gr1cs::ConstraintSynthesizer;
use groth16_wrap::{golden, pk_from_compressed_bytes, pk_to_compressed_bytes, prove_with_pk, seeded_setup, verify_with_vk, Fr};

/// 真实生产出证腿产物的公开内存手段（gen-sol 语料：prove-batch K=4 手 0，
/// program_hash = 批程序钉扎值）。语句与见证都取自 `golden.rs` 常量本身 ——
/// 本文件不再抄第二份字面量，形状漂移时不会"测试还绿、常量已旧"。
fn golden_segment() -> (WrapStatement, WrapWitness) {
    (
        golden::golden_statement().expect("golden statement"),
        golden::golden_witness().expect("golden witness"),
    )
}

use groth16_wrap::Felt252;

#[test]
fn prove_then_verify_roundtrip() {
    let (statement, witness) = golden_segment();
    let circuit = WrapCircuit {
        statement,
        witness: witness.clone(),
    };
    let pk = seeded_setup(circuit.clone()).expect("setup");
    let proof = prove_with_pk(&pk, &circuit).expect("prove");
    let ok = verify_with_vk(&pk.vk, &[statement.program_hash, statement.hand_binding, statement.fact], &proof)
        .expect("verify inputs");
    assert!(ok, "roundtrip proof must verify");
}

/// 篡改公开输入（fact/hand_binding 各试一次）→ 链下验证必须拒绝。
#[test]
fn tampered_statements_are_rejected() {
    let (statement, witness) = golden_segment();
    let circuit = WrapCircuit { statement, witness };
    let pk = seeded_setup(circuit.clone()).expect("setup");
    let proof = prove_with_pk(&pk, &circuit).expect("prove");

    let wrong_fact = [statement.program_hash, statement.hand_binding, statement.fact + Fr::from(1u64)];
    assert!(
        !verify_with_vk(&pk.vk, &wrong_fact, &proof).unwrap(),
        "wrong fact must fail"
    );

    let wrong_hb = [statement.program_hash, statement.hand_binding + Fr::from(1u64), statement.fact];
    assert!(
        !verify_with_vk(&pk.vk, &wrong_hb, &proof).unwrap(),
        "wrong hand_binding must fail"
    );
}

/// 金向量段形 = 九人桌口径（前缀 16 + 16 词返回数组 = 17 felts）。
/// 这一条是"形状漂移"的正向闸：产物或电路任一侧回到旧口径即红。
#[test]
fn golden_segment_is_nine_max_shape() {
    let (_, witness) = golden_segment();
    assert_eq!(witness.output.len(), OUTPUT_LEN, "段长必须 = OUTPUT_LEN");
    assert_eq!(witness.output[0], Felt252::from(SEGMENT_LEN), "前缀必须是 16");
    assert_eq!(witness.output[1], Felt252::from(SEGMENT_MAGIC), "[1] 必须是 MAGIC");
    witness.validate().expect("九人桌段形必须被接受");
}

/// 见证形状违规（长度 / 长度前缀 / MAGIC）必须被 validate 拒绝。
#[test]
fn witness_validation_gates() {
    let (_, mut witness) = golden_segment();
    // 旧（八人桌）前缀 15 —— 迁移后必须拒绝
    witness.output[0] = Felt252::from(15u64);
    assert!(witness.validate().is_err());
    witness.output[0] = Felt252::from(SEGMENT_LEN);
    witness.output[1] += Felt252::from(1u64);
    assert!(witness.validate().is_err());
    // 段被截短一词
    let (_, w) = golden_segment();
    witness.output = w.output[..OUTPUT_LEN - 1].to_vec();
    assert!(witness.validate().is_err());
}

/// 宿主 fact 与 fact-verify 的公式同源：hand_binding 必须绑到 output[5]。
#[test]
fn hand_binding_binds_segment_slot_5() {
    let (mut statement, witness) = golden_segment();
    // 把见证里 output[5]（= hand_binding 槽）换成别的值，fact 相应重算，
    // 语句的 hand_binding 保持不变 → 电路不满足（不能伪造不同 binding）。
    let program_hash = felt_from_hex(golden::GOLDEN_PROGRAM_HASH).unwrap();
    let mut tampered = witness.clone();
    tampered.output[groth16_wrap::wrap_circuit::HAND_BINDING_INDEX] += Felt252::from(1u64);
    statement.fact = felt_to_fr(&tampered.expected_fact(&program_hash));
    let cs = ark_relations::gr1cs::ConstraintSystem::<Fr>::new_ref();
    WrapCircuit { statement, witness: tampered }
        .generate_constraints(cs.clone())
        .unwrap();
    assert!(!cs.is_satisfied().unwrap(), "swapped binding slot must break satisfaction");
}

/// 批量电路（K=2）：一次 setup/一次证明覆盖两手语句。
#[test]
fn batch_of_two_proves_and_verifies() {
    let (statement, witness) = golden_segment();
    let ph = statement.program_hash;
    let hands = vec![
        BatchHand { statement, witness: witness.clone() },
        // 第二手换一个 hand_binding（见证槽位同步换），fact 重算
        {
            let hb2 = felt_from_hex("0xbbbb").unwrap();
            let mut out2 = witness.output.clone();
            out2[groth16_wrap::wrap_circuit::HAND_BINDING_INDEX] = hb2;
            let w2 = WrapWitness { output: out2 };
            let fact2 = w2.expected_fact(&felt_from_hex(golden::GOLDEN_PROGRAM_HASH).unwrap());
            BatchHand {
                statement: WrapStatement {
                    program_hash: ph,
                    hand_binding: felt_to_fr(&hb2),
                    fact: felt_to_fr(&fact2),
                },
                witness: w2,
            }
        },
    ];
    let circuit = BatchCircuit::new(ph, hands).expect("batch circuit");
    let pk = seeded_setup(circuit.clone()).expect("batch setup");
    let proof = prove_with_pk(&pk, &circuit).expect("batch prove");
    let mut publics = vec![ph];
    for h in &circuit.hands {
        publics.push(h.statement.hand_binding);
        publics.push(h.statement.fact);
    }
    assert!(
        verify_with_vk(&pk.vk, &publics, &proof).expect("verify"),
        "batch proof must verify"
    );
}

/// 金向量一致性：提交的常量若已生成，必须能本地验证通过（PLACEHOLDER 时跳过）。
#[test]
fn golden_vector_constants_verify_locally() {
    if golden::GOLDEN_FACT.starts_with("PLACEHOLDER") {
        eprintln!("golden.rs 尚未生成（运行 gen-sol）——跳过");
        return;
    }
    let statement = golden::golden_statement().unwrap();
    let proof = golden::golden_proof().unwrap();
    let vk = golden::golden_verifying_key().unwrap();
    let ok = verify_with_vk(&vk, &[statement.program_hash, statement.hand_binding, statement.fact], &proof)
        .expect("verify");
    assert!(ok, "committed golden vector must verify");
}

/// PK 工件往返：压缩字节 → 反序列化 → 用"加载出来的 PK"出证，必须与
/// "现场 setup 的 PK"出出**逐字节相同**的证明（`seeded_setup`/`prove_with_pk`
/// 都是固定种子），并且链下验证通过、篡改公开输入被拒。
///
/// 这条是弹性/预热出证方案的地基：它证明"换机器、换进程、走盘"都不会改变
/// VK 与证明，因此链上那份已部署的 verifier 不会因为出证机不同而拒收。
/// （**跨架构**仍未证 —— 见 docs/PROVING_CAPACITY.md §10e 的待办。）
#[test]
fn pk_artifact_roundtrip_yields_identical_proof() {
    let (statement, witness) = golden_segment();
    let circuit = WrapCircuit { statement, witness };

    let pk = seeded_setup(circuit.clone()).expect("setup");
    let fresh = prove_with_pk(&pk, &circuit).expect("prove fresh");

    let bytes = pk_to_compressed_bytes(&pk).expect("pk serialize");
    let pk2 = pk_from_compressed_bytes(&bytes).expect("pk deserialize");
    let loaded = prove_with_pk(&pk2, &circuit).expect("prove loaded");

    assert_eq!(pk.vk, pk2.vk, "PK 工件往返后 VK 必须逐字相同");
    assert_eq!(fresh, loaded, "同种子下证明必须逐字相同（弹性机可 diff 自检）");

    let pubs = [statement.program_hash, statement.hand_binding, statement.fact];
    assert!(verify_with_vk(&pk2.vk, &pubs, &loaded).expect("verify"), "加载 PK 的证明要能验");
    let tampered = [statement.program_hash, statement.hand_binding, statement.fact + Fr::from(1u64)];
    assert!(!verify_with_vk(&pk2.vk, &tampered, &loaded).expect("verify neg"), "篡改 fact 必须被拒");
}
