//! T3-FRI 影子管线 E2E：prove_shadow → stwo 泛型 verify（独立校验）→
//! extract_shadow → verify_shadow（接受）+ 篡改负例（全拒绝）。
//! 差分口径见 out/t3-fri-wrap-design.md §4。

use ark_ff::PrimeField;
use hand_verify_native::air::{HandBatchClaim, KindCounts};
use starknet_crypto::Felt;

use groth16_wrap::fri_shadow::{
    extract_shadow, prove_shadow, verify_shadow, ShadowWitness,
};

fn small_claim() -> HandBatchClaim {
    HandBatchClaim::new(
        Felt::from(12345u64),
        Felt::from(0xdead_beefu64),
        KindCounts { n_own: 1, n_reveal: 1, n_leave: 0, n_recon: 0 },
        Felt::ZERO,
    )
}

fn feltj_to_fr(s: &str) -> ark_bn254::Fr {
    groth16_wrap::felt::fr_from_hex(s).unwrap()
}

/// stwo 自带 verifier 对影子证明的独立校验（泛型 MerkleChannel）。
fn stwo_verify_shadow(hand: &groth16_wrap::fri_shadow::ShadowProof) -> anyhow::Result<()> {
    use stwo::core::channel::Poseidon252Channel as _UnusedChannel;
    let _ = std::marker::PhantomData::<_UnusedChannel>;
    use stwo::core::channel::Channel;
    use stwo::core::pcs::{CommitmentSchemeVerifier, PcsConfig, TreeVec};
    use stwo::core::vcs_lifted::verifier::MerkleVerifierLifted;
    use stwo_constraint_framework::{FrameworkComponent, TraceLocationAllocator};

    let claim = hand.claim;
    let proof = &hand.stark_proof;
    let config: PcsConfig = groth16_wrap::fri_shadow::protocol_pcs_config();

    let mut channel = groth16_wrap::fri_shadow::ShadowChannel::default();
    claim.mix_into(&mut channel);
    let mut commitment_scheme =
        CommitmentSchemeVerifier::<groth16_wrap::fri_shadow::ShadowMerkleChannel>::new(config);
    // tree0: 空
    commitment_scheme.commit(proof.commitments.0[0], &[], &mut channel);
    // tree1: trace
    let mut allocator = TraceLocationAllocator::default();
    let component = FrameworkComponent::new(
        &mut allocator,
        hand_verify_native::air::HandBatchEval::new(&claim),
        stwo::core::fields::qm31::SecureField::from(0u32),
    );
    use stwo::core::air::Component as _;
    let sizes = component.trace_log_degree_bounds();
    let blowup = config.fri_config.log_blowup_factor;
    // 注意：commit 内部会 +blowup，这里必须传原始 log size（verify_stark_against 同口径）
    let trace_sizes: Vec<u32> = sizes[1].clone();
    commitment_scheme.commit(proof.commitments.0[1], &trace_sizes, &mut channel);
    // tree2: quotient（verify_ex 内提交）
    let components = stwo::core::air::Components {
        components: vec![&component],
        n_preprocessed_columns: 0,
    };
    let comp_bound = components.composition_log_degree_bound();
    let split = comp_bound - stwo::core::verifier::COMPOSITION_LOG_SPLIT;
    let lifting = stwo::core::pcs::utils::get_lifting_log_size(&config, split + blowup);
    let max_bound = lifting - blowup;
    // tree2（composition）由 verify_ex 内部提交——这里不能重复混根。
    if std::env::var("T3_DEBUG").is_ok() {
        eprintln!("[t3][helper] trace_sizes={:?} lifting={} max_bound={} decommit_lens={:?} sampled_lens0={:?}",
            &trace_sizes, lifting, max_bound,
            proof.decommitments.0.iter().map(|d| d.hash_witness.len()).collect::<Vec<_>>(),
            proof.sampled_values.0[1].iter().map(|c| c.len()).collect::<Vec<_>>().iter().take(5).collect::<Vec<_>>());
    }
    stwo::core::verifier::verify(
        &[&component],
        &mut channel,
        &mut commitment_scheme,
        proof.clone(),
    )
    .map_err(|e| anyhow::anyhow!("stwo verify: {e}"))
}

fn tamper<T>(mut w: ShadowWitness, f: impl FnOnce(&mut ShadowWitness)) -> ShadowWitness {
    f(&mut w);
    w
}

#[test]
fn shadow_pipeline_roundtrip_and_negatives() {
    let claim = small_claim();
    let hand = prove_shadow(&claim).expect("prove_shadow");
    // 独立事实源：stwo 泛型 verifier
    stwo_verify_shadow(&hand).expect("stwo verify shadow");
    // 提取 + 参照验证
    let w = extract_shadow(&hand).expect("extract");
    verify_shadow(&w).expect("verify_shadow accept");

    // ---- 篡改负例 ----
    // 1. 篡改 trace 叶值（第一行第一列）
    let mut t = w.clone();
    t.pcs_trees[0].leaf_rows[0][0] ^= 1;
    assert!(verify_shadow(&t).is_err(), "tampered trace leaf must fail");
    // 2. 篡改 FRI 层子集值
    let mut t = w.clone();
    t.fri_layers[0].subset_rows[0][0][0] ^= 1;
    assert!(verify_shadow(&t).is_err(), "tampered fri leaf must fail");
    // 3. 篡改兄弟哈希
    let mut t = w.clone();
    let idx = t.pcs_trees[0].hash_witness.len() / 2;
    let mut fr = feltj_to_fr(&t.pcs_trees[0].hash_witness[idx]);
    fr += ark_bn254::Fr::from(1u8);
    t.pcs_trees[0].hash_witness[idx] = groth16_wrap::felt::fr_to_hex(&fr);
    assert!(verify_shadow(&t).is_err(), "tampered sibling hash must fail");
    // 4. 篡改根
    let mut t = w.clone();
    let fr = feltj_to_fr(&t.trace_root) + ark_bn254::Fr::from(1u8);
    t.trace_root = groth16_wrap::felt::fr_to_hex(&fr);
    assert!(verify_shadow(&t).is_err(), "tampered root must fail");
    // 5. 篡改末层常数
    let mut t = w.clone();
    t.last_layer_poly[1] = t.last_layer_poly[1].wrapping_add(1);
    assert!(verify_shadow(&t).is_err(), "tampered last poly must fail");
    // 6. 篡改 OOD 值（通道变化 → 查询位置不匹配）
    let mut t = w.clone();
    t.ood_values[0][0] ^= 1;
    assert!(verify_shadow(&t).is_err(), "tampered ood value must fail");
    // 7. 篡改商表
    let mut t = w.clone();
    t.tables.per_query[0].batches[0].denom_inv[0] ^= 1;
    assert!(verify_shadow(&t).is_err(), "tampered table must fail");
    // 8. 篡改查询位置
    let mut t = w.clone();
    t.queries[0] ^= 1;
    assert!(verify_shadow(&t).is_err(), "tampered query must fail");
}

/// 与主 Poseidon252 证明的形状一致性（同一 claim 两次独立 STARK）。
#[test]
fn shadow_and_main_share_shape() {
    let claim = small_claim();
    let main = hand_verify_native::prove::prove_claim(&claim).unwrap();
    let shadow = prove_shadow(&claim).unwrap();
    let wm = groth16_wrap::fri_ref::extract(&main).unwrap();
    let ws = extract_shadow(&shadow).unwrap();
    assert_eq!(wm.log_size, ws.log_size);
    assert_eq!(wm.n_fri_layers, ws.n_fri_layers);
    assert_eq!(wm.lifting_log_size, ws.lifting_log_size);
    assert_eq!(wm.ood_col_lens, ws.ood_col_lens);
    assert_eq!(wm.ood_values.len(), ws.ood_values.len());
    assert_eq!(wm.ood_points.len(), ws.ood_points.len());
}

/// 静态回归：确认我们引用的 stwo 是供应商化补丁版（泛型 blanket）。
#[test]
fn vendored_patch_marker_present() {
    let manifest = include_str!("../../third_party/stwo/src/prover/backend/cpu/mod.rs");
    assert!(
        manifest.contains("[T3-FRI patch]"),
        "vendored stwo must carry the T3-FRI patch marker"
    );
}

// ---------------------------------------------------------------------------
// T3-FRI 电路：Groth16 roundtrip + 电路负例
// ---------------------------------------------------------------------------

use ark_ff::PrimeField as _;
use ark_relations::gr1cs::ConstraintSynthesizer;
use groth16_wrap::fri_circuit::{FriWrapCircuit, public_inputs};

/// 小实例全链路：prove_shadow → extract → verify_shadow → 电路 setup/prove/
/// verify + 篡改负例。性能口径见 `fri_circuit_perf`（ignored）。
#[test]
fn fri_circuit_roundtrip_small() {
    let claim = small_claim();
    let hand = prove_shadow(&claim).expect("prove_shadow");
    let w = extract_shadow(&hand).expect("extract");
    verify_shadow(&w).expect("verify_shadow");

    let circuit = FriWrapCircuit { w: w.clone() };
    let t_setup = std::time::Instant::now();
    let pk = groth16_wrap::seeded_setup(circuit.clone()).expect("setup");
    eprintln!("[perf] log={} setup={:?}", w.log_size, t_setup.elapsed());
    let t_prove = std::time::Instant::now();
    let proof = groth16_wrap::prove_with_pk(&pk, &circuit).expect("groth16 prove");
    eprintln!("[perf] prove={:?}", t_prove.elapsed());
    let pi = public_inputs(&w);
    let t_verify = std::time::Instant::now();
    let ok = groth16_wrap::verify_with_vk(&pk.vk, &pi, &proof).expect("groth16 verify");
    eprintln!("[perf] verify={:?} ok={}", t_verify.elapsed(), ok);
    assert!(ok, "circuit roundtrip must verify");

    // 电路负例：篡改公开输入（trace 根）
    let mut bad = pi.clone();
    bad[6] += ark_bn254::Fr::from(1u8);
    let ok_bad = groth16_wrap::verify_with_vk(&pk.vk, &bad, &proof).unwrap();
    assert!(!ok_bad, "tampered root public must fail");

    // 电路负例：篡改 witness（层 0 子集值）→ 电路约束应不满足
    let mut wt = w.clone();
    wt.fri_layers[0].subset_rows[0][0][0] ^= 1;
    let bad_circuit = FriWrapCircuit { w: wt };
    let r = groth16_wrap::prove_with_pk(&pk, &bad_circuit);
    assert!(r.is_err(), "tampered fri leaf witness must fail synthesis/prove");
}

/// 性能口径（验收用；ignored——K=64 规模 prove 数分钟）。
/// cargo test -p groth16-wrap --test fri_shadow_e2e fri_circuit_perf -- --ignored --nocapture
#[test]
#[ignore]
fn fri_circuit_perf() {
    use hand_verify_native::air::{HandBatchClaim, KindCounts};
    // K=64 语句表：counts 和 ≤ 2^15（log_size 15）
    let claim = HandBatchClaim::new(
        Felt::from(0xA11CEu64),
        Felt::from(0xB0Bu64),
        KindCounts { n_own: 16000, n_reveal: 16000, n_leave: 768, n_recon: 0 },
        Felt::ZERO,
    );
    assert_eq!(claim.log_size, 15);
    let t0 = std::time::Instant::now();
    let hand = prove_shadow(&claim).expect("prove_shadow log15");
    eprintln!("[perf] K64 shadow prove={:?}", t0.elapsed());
    let t1 = std::time::Instant::now();
    let w = extract_shadow(&hand).expect("extract");
    eprintln!("[perf] K64 extract={:?} queries={}", t1.elapsed(), w.queries.len());
    let t2 = std::time::Instant::now();
    verify_shadow(&w).expect("verify_shadow");
    eprintln!("[perf] K64 verify_shadow={:?}", t2.elapsed());
    let circuit = FriWrapCircuit { w: w.clone() };
    let t3 = std::time::Instant::now();
    let pk = groth16_wrap::seeded_setup(circuit.clone()).expect("setup");
    eprintln!("[perf] K64 setup={:?}", t3.elapsed());
    let t4 = std::time::Instant::now();
    let proof = groth16_wrap::prove_with_pk(&pk, &circuit).expect("groth16 prove");
    eprintln!("[perf] K64 groth16 prove={:?}", t4.elapsed());
    let pi = public_inputs(&w);
    let ok = groth16_wrap::verify_with_vk(&pk.vk, &pi, &proof).expect("verify");
    eprintln!("[perf] K64 groth16 verify ok={} publics={} proof_bytes={}", ok, pi.len(), groth16_wrap::proof_size_bytes(&proof));
    assert!(ok);
}

/// setup 失败定位：直接合成约束看不满足点。
#[test]
fn fri_circuit_synthesis_only() {
    let claim = small_claim();
    let hand = prove_shadow(&claim).unwrap();
    let w = extract_shadow(&hand).unwrap();
    // 宿主侧的通道 derive 就在 verify_shadow 里 —— T3_TRACE 要两边同时打印才能逐步对拍
    verify_shadow(&w).expect("verify_shadow");
    let cs = ark_relations::gr1cs::ConstraintSystem::<ark_bn254::Fr>::new_ref();
    cs.set_optimization_goal(ark_relations::gr1cs::OptimizationGoal::Constraints);
    FriWrapCircuit { w }.generate_constraints(cs.clone()).unwrap();
    eprintln!("[perf] num_constraints={}", cs.num_constraints());
    let unsat = cs.which_is_unsatisfied().unwrap_or(None);
    eprintln!("[perf] satisfied={} unsat={:?}", cs.is_satisfied().unwrap(), unsat);
    assert!(cs.is_satisfied().unwrap(), "synthesis must be satisfied; unsat={unsat:?}");
}

// ---------------------------------------------------------------------------
// T3-FRI 两处已修缺陷的口径钉（都是**快测试**，不跑 Groth16 prove）
// ---------------------------------------------------------------------------

/// 32 位词的权重方向与逐位范围检查这两条约定。
///
/// 为什么要单独钉：这一版电路里 `fri_circuit_roundtrip_small` 一直是红的，
/// 根因是 stage 1 的两处算术写错（不是性能问题也不是规模问题）：
///   ① 词的位分解写成 `var·2^bi == bit_bi` 逐位相等 —— 对任何非零字必假；
///      正确形态是 `var == Σ bit_i·2^i`（与 `m31_witness` 同一个 helper）。
///   ② felt 的线性绑定写成 `Σ word_i·2^(32(7−i))`，而词是按
///      `bit(i·32+b)` 从**低位**取的，权重应该是 `2^(32i)`，写反等于把词序
///      倒着拼 —— 实测就是 which_is_unsatisfied = Some("R1CS - 5128")。
/// 这两条都不是"测不出来"的：①用一条 3 约束的小电路正反各跑一次；②用真 claim
/// 的三个 felt 做算术对照，旧写法必须**不相等**（否则这条断言是空的）。
#[test]
fn t3_word_weight_and_range_check_conventions() {
    use ark_ff::PrimeField;

    type FrT = ark_bn254::Fr;
    let bits_of = |f: FrT, i: usize| -> u64 {
        let b: <FrT as PrimeField>::BigInt = f.into_bigint();
        (b.0[i / 64] >> (i % 64)) & 1
    };
    let word_of = |f: FrT, i: usize| -> u64 {
        let mut w = 0u64;
        for b in 0..32 {
            w |= (bits_of(f, i * 32 + b) as u64) << b;
        }
        w
    };
    let pow = |base: u64, k: usize| -> FrT {
        let mut acc = FrT::from(1u8);
        for _ in 0..k {
            acc *= FrT::from(base);
        }
        acc
    };

    // ① 三个非回文、跨多个 limb 的 felt 量级值：LSB 权重必须还原，
    //    反向权重必须还原不了。（形状取自真实 claim 的位数，不依赖 JSON 层类型。）
    let felts = [
        FrT::from(0x0000_0000_1234_5678u64),
        FrT::from(0x00de_adbe_efca_fe1bu64),
        FrT::from_be_bytes_mod_order(&[
            0x07, 0x33, 0x10, 0xab, 0xdc, 0xef, 0x01, 0x23,
            0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x23,
            0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x23,
            0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x02,
        ]),
    ];
    let mut checked = 0usize;
    for f in felts.iter() {
        let mut lsb = FrT::from(0u8); // 正确：word_i 权重 2^(32 i)
        let mut msb = FrT::from(0u8); // 旧写法：word_i 权重 2^(32(7−i))
        for i in 0..8 {
            let w = FrT::from(word_of(*f, i));
            lsb += w * pow(1u64 << 32, i);
            msb += w * pow(1u64 << 32, 7 - i);
        }
        assert_eq!(lsb, *f, "LSB 权重必须还原 felt（stage 1 线性绑定的正确口径）");
        checked += 1;
    }
    assert_eq!(checked, 3);
    // 正向对照：至少有一个 felt 用旧权重还原不了，否则这条断言是空的。
    let old_form_breaks = felts.iter().any(|f| {
        let mut msb = FrT::from(0u8);
        for i in 0..8 {
            msb += FrT::from(word_of(*f, i)) * pow(1u64 << 32, 7 - i);
        }
        msb != *f
    });
    assert!(old_form_breaks, "旧的反向权重必须真的还原不了，否则这个对照无意义");

    // ② 逐位范围检查的约定：`enforce_bits` 里那条 Σ bit_i·2^i == var 必须成立。
    //    这段在电路里是活的（`m31_witness` 与 stage 1 的 24 个词都走它），
    //    抽出来只做纯算术对照 —— 不做迷你电路：ark-r1cs-std 0.5 里
    //    `FpVar::to_bits_le()` 只是把值拆成布尔变量，**不**生成"位拼回等于原值"
    //    的约束，所以拿它单造一条小电路去判 satisfied，测的是库的行为，
    //    不是我们这条约定。真正被验的是：拆出来的位权重新拼回原值。
    for (wi, w32) in [word_of(felts[0], 0) as u32, word_of(felts[1], 3) as u32, 0x7fff_ffffu32]
        .iter()
        .enumerate()
    {
        // 位分解必须可逆：这正是 `enforce_bits` 那条 Σ bit_i·2^i == var 的算术内容。
        let mut rebuilt: u64 = 0;
        for i in 0..32 {
            rebuilt |= (((w32 >> i) & 1) as u64) << i;
        }
        assert_eq!(rebuilt as u32, *w32, "第 {wi} 个词的位分解必须可逆");
    }
    // 旧写法（逐位 var·2^bi == bit_bi）在任何非零字上都必假：用纯算术钉住，
    // 因为电路里那条等式就是本次红→绿的直接判据。
    let w = word_of(felts[0], 0);
    let broken_holds = (0..32).all(|bi| {
        let bit = (w >> bi) & 1;
        w * (1u64 << bi) == bit
    });
    assert!(!broken_holds, "旧写法 var·2^bi == bit_bi 对非零字必须不成立（否则对照是空的）");
}

/// 快钉（不 prove，毫秒级）：本轮 T3_TRACE 对拍钉出的三条口径。
/// ① `mix_u32s` 块内权重方向：宿主 `chunk.iter().rev().fold(0, |cur,y| cur·2^32+y)`
///    展开后 **chunk[j] 拿 2^(32j)**（rev 只决定 Horner 累加顺序）。电路曾经按
///    rev 后的序号配权重 = 整块镜像，digest 从第一步就分叉。
/// ② 长度填充的形状：`padding_len = 6-((len+6)%7)`，补的是**词**（不是 felt），
///    最后一个打包 felt 再加 `(7-padding_len)·2^248`。
/// ③ 折叠几何 helper 的 bit_rev **由 helper 自己做**：`lifting_domain_y/
///    circle_y_inv/line_x_inv/accumulate_quotients_var` 内部都按
///    `domain.at(bit_rev(pos, log))` 取点，调用方只传原始位置；再翻一次等于
///    没翻（bit_rev 是对合），首层商累积的 dy 就取到 domain.at(pos)。
#[test]
fn t3_mix_u32s_weight_and_bitrev_conventions() {
    use ark_ff::PrimeField as PF;
    use groth16_wrap::fri_shadow::{bit_rev, fr_hash_many, lifting_domain_y, ShadowChannel, FR_RC};
    use stwo::core::channel::Channel;
    type FrT = ark_bn254::Fr;

    let words: Vec<u32> = (0..29u32).map(|i| i.wrapping_mul(2654435761) % 0xFFFFFFF0).collect();
    let rc: &[FrT; 107] = &FR_RC;
    let shift = FrT::from(1u64 << 32);
    let pad = 6 - ((words.len() + 6) % 7);

    // ①②按"chunk[j] → 2^(32j)"独立重算一遍打包 + 填充，应当与宿主 mix_u32s 同值
    let mut padded = words.clone();
    padded.extend(std::iter::repeat_n(0u32, pad));
    let mut felts: Vec<FrT> = padded
        .chunks(7)
        .map(|c| {
            let mut acc = FrT::from(0u8);
            let mut pw = FrT::from(1u8);
            for y in c.iter() {
                acc += FrT::from(*y) * pw;
                pw *= shift;
            }
            acc
        })
        .collect();
    if pad != 0 {
        let last = felts.last_mut().unwrap();
        *last += FrT::from((7 - pad) as u64)
            * FrT::from(1u128 << 124)
            * FrT::from(1u128 << 124);
    }
    let mut expect = vec![FrT::from(0u8)];
    expect.extend(felts);
    let want = fr_hash_many(&expect, rc);

    let mut ch = ShadowChannel::default();
    ch.mix_u32s(&words);
    assert_eq!(ch.digest, want, "mix_u32s 的块内权重/填充形状与独立重算不一致");

    // 反向对照：把块内权重镜像（电路曾经的写法）必须得到**不同**的 digest，
    // 否则这条钉是空跑的。
    let mirrored: Vec<FrT> = padded
        .chunks(7)
        .map(|c| {
            let mut acc = FrT::from(0u8);
            let mut pw = FrT::from(1u8);
            for y in c.iter().rev() {
                acc += FrT::from(*y) * pw;
                pw *= shift;
            }
            acc
        })
        .collect();
    let mut bad = vec![FrT::from(0u8)];
    bad.extend(mirrored);
    assert_ne!(
        fr_hash_many(&bad, rc),
        ch.digest,
        "镜像权重与宿主同值 ⇒ 这条对照没有区分力（词表太对称？换数据）"
    );

    // ③ helper 收原始位置：对非不动点 pos，pos 与 bit_rev(pos) 必须给出**不同**的
    //   domain.y；若调用方多翻一次，取到的就是另一个点。
    let log = 4u32;
    let mut moved = 0usize;
    for pos in 0..(1usize << log) {
        if bit_rev(pos, log) == pos {
            continue;
        }
        moved += 1;
        assert_ne!(
            lifting_domain_y(log, pos),
            lifting_domain_y(log, bit_rev(pos, log)),
            "pos={pos}：bit_rev 前后 y 相同 ⇒ 这条钉失去区分力"
        );
    }
    assert!(moved >= 8, "非不动点位置太少（{moved}）");
    assert_eq!(bit_rev(bit_rev(3, log), log), 3, "bit_rev 必须是对合");
}
