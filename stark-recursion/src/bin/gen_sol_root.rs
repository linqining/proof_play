//! gen-sol-root —— **目标架构（1 批 → 1 个 STARK 批终证 → 1 个常数尺寸 Groth16）**
//! 的出证 + Solidity 集成件驱动（feature `groth16-baseline` 内）。
//!
//! 与 `gen-sol-batch` 的区别就是本文件的主题：`BatchCircuit` 的公开输入是
//! `2·sub_n+1`（每手都要上链），而 `RootCircuit` 的公开输入**恒为 5 个**
//! （[aggregator_program_hash, acc_prev, root_hi, root_lo, batch_fact]），
//! **与 K 无关** ⇒ 一批一个证明、链上一次数值。
//!
//! # 输入 = prove-batch.sh 的真产物（不给缺省语料）
//!
//! ```text
//! cargo run -p stark-recursion --features groth16-baseline --bin gen-sol-root -- \
//!   --batch-dir /tmp/cap8 [--aph <hex32>] [--emit-sol]
//! ```
//!
//! 读 `<batch-dir>/run_b/public_outputs.json`（17K+4 形状）+ `<batch-dir>/manifest.json`，
//! 逐手重算 fact/binding（`BatchPlan::new` 的 fail-closed 校验），并把
//! **三方对拍**打印出来：宿主 keccak 根 ↔ manifest 根 ↔ 公开段尾 hi/lo。
//!
//! # 语义边界（本驱动不掩盖的两件事，务必读完再用产物）
//!
//! 1. **`batch_fact` 公式不是一套**。批终证电路内算的是
//!    `poseidon([acc_prev, root_hi, root_lo, k] ++ 17K 段)`（`stark_final::expected_batch_fact`），
//!    而 `RootCircuit` 算的是 `poseidon([aph ‖ 8 词根输出 ‖ acc_prev ‖ hi ‖ lo])`
//!    （`chain::derive_batch_fact`）。本驱动把**两个值都打印**（`cairo_fact` /
//!    `root_fact`），累加链该钉哪一个必须先由协议定，不能默认互换。
//! 2. **常数公开输入 = 链上不再有逐手台账**。`SettleBatch` 逐手写
//!    `settledFact[hand_binding]`（同一手不可重复入账）；`settleRoot` 的公开输入里
//!    根本没有 binding ⇒ 该保证只能由链下（fact-verify + 批根锚）承担。
//!
//! 两条都不是本驱动的缺陷，是 `RootCircuit` 这条路本身的信任边界（同
//! `docs/PROVING_CAPACITY.md` §5d：本电路**不验证 STARK**）。
//!
//! # 计时/内存口径
//!
//! 分段打印 `constraints / setup / prove / verify`，并自带 `getrusage` 峰值 RSS
//! （macOS=字节、Linux=KiB），这样在服务器上不必依赖 `/usr/bin/time -l` 的
//! "只统计 time 自己那层"那几个坑字段。
//!
//! # 弹性/burst 出证口径（2026-10-13 实测，`docs/PROVING_CAPACITY.md` §10e）
//!
//! 这个二进制就是弹性出证的作业入口：输入是一份 prove-batch 产物目录，输出是
//! `root_wrap.json`（publics + proof + 452 B calldata），**全程不碰私钥**，签名与广播
//! 留在 poster 侧。三条实测约束决定怎么开这台机：
//! - 峰值 RSS **8.5 GiB 且与线程数无关**（4 线程 8.46 / 12 线程 8.52）⇒ 实例按 ≥32 GB 档买；
//! - `seeded_setup` 与 `prove_with_pk` 都是**固定种子** ⇒ 同输入在任何机器上出**逐字节相同**
//!   的证明（回归测试 `groth16-wrap/tests/roundtrip.rs::pk_artifact_roundtrip_yields_identical_proof`），
//!   所以弹性机可 diff 自检；**跨架构仍未证**，探针是 `--emit-sol` 后比对 `.sol` 与 proof 的 md5；
//! - **别传 PK**：`--dump-pk` 量出来是 670 MiB，`--load-pk` 读回 246 s > 现场 setup 30–57 s。

use anyhow::{Context, Result, anyhow};
use ark_relations::gr1cs::{ConstraintSynthesizer, ConstraintSystem};
use groth16_wrap::felt::{felt_from_hex, fr_to_felt, Felt252, Fr};
use groth16_wrap::{
    ProofJson, g1_to_hex, g2_to_hex, load_pk_compressed, prove_with_pk, save_pk_compressed,
    seeded_setup, verify_with_vk,
};
use stark_recursion::chain::{BatchPlan, HandEntry, ROOT_OUTPUT_WORDS};
use stark_recursion::onchain::{encode_settle_root_calldata, fr_publics_to_hex};
use stark_recursion::root_circuit::{RootCircuit, derive_statement, host_check};
use stark_recursion::stark_final::{SEGMENT_LEN, parse_final_output};
use std::path::{Path, PathBuf};
use std::time::Instant;

/// 峰值 RSS（bench-recursion 同式；macOS 返回字节、Linux 返回 KiB）。
fn peak_rss_bytes() -> u64 {
    #[cfg(target_os = "macos")]
    {
        let mut ru: libc::rusage = unsafe { std::mem::zeroed() };
        unsafe {
            if libc::getrusage(libc::RUSAGE_SELF, &mut ru) == 0 {
                return ru.ru_maxrss as u64;
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut ru: libc::rusage = unsafe { std::mem::zeroed() };
        unsafe {
            if libc::getrusage(libc::RUSAGE_SELF, &mut ru) == 0 {
                return ru.ru_maxrss as u64 * 1024;
            }
        }
    }
    0
}

fn mib(bytes: u64) -> f64 {
    bytes as f64 / (1024.0 * 1024.0 * 1024.0)
}

/// 人读的字节量（PK 工件大小用，决定"随镜像分发"还是"现场重跑 setup"）。
fn human_bytes(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KiB", "MiB", "GiB"];
    let mut v = bytes as f64;
    let mut u = 0usize;
    while v >= 1024.0 && u < UNITS.len() - 1 {
        v /= 1024.0;
        u += 1;
    }
    if u == 0 { format!("{bytes} B") } else { format!("{v:.1} {}", UNITS[u]) }
}

/// 批终证公开输出 JSON（prove-hand 产物）。
#[derive(serde::Deserialize)]
struct PublicOutputs {
    program_hash: String,
    output: Vec<String>,
}

fn felt_hex(h: &str) -> Result<Felt252> {
    felt_from_hex(h).map_err(|e| anyhow!("bad felt hex {h}: {e}"))
}

/// Solidity 注入用的 VK 十六进制包（G2 已按 EIP-197 字序换好）。
struct RootWrapVkHex {
    alpha: [String; 2],
    beta_evm: [String; 4],
    gamma_evm: [String; 4],
    delta_evm: [String; 4],
    ic: Vec<[String; 2]>,
}

/// `manifest.json` 里本驱动要做对拍的字段（缺文件不报错——manifest 是阶段 B
/// 产物，单独跑金向量时可以没有）。`k` 在真产物里是 **JSON 整数**（本轮实测），
/// 所以用手写解析而不是 derive。
struct Manifest {
    acc_prev: String,
    expected_batch_fact: String,
    keccak_batch_root: String,
    k: usize,
}

impl Manifest {
    /// 从 JSON 取值（`k` 是整数；其余是 0x 字符串）。
    fn from_value(v: serde_json::Value) -> Result<Self> {
        let s = |k: &str| -> Result<String> {
            v.get(k)
                .and_then(|x| x.as_str())
                .map(str::to_string)
                .ok_or_else(|| anyhow!("manifest 缺字段 {k}"))
        };
        let k = v
            .get("k")
            .and_then(|x| x.as_u64())
            .ok_or_else(|| anyhow!("manifest.k 不是整数"))? as usize;
        Ok(Self {
            acc_prev: s("acc_prev")?,
            expected_batch_fact: s("expected_batch_fact")?,
            keccak_batch_root: s("keccak_batch_root")?,
            k,
        })
    }
}

fn main() -> Result<()> {
    let mut batch_dir: Option<PathBuf> = None;
    let mut aph: Option<String> = None;
    let mut emit_sol = false;
    let mut dump_pk: Option<PathBuf> = None;
    let mut load_pk: Option<PathBuf> = None;
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--batch-dir" => {
                i += 1;
                batch_dir = Some(PathBuf::from(args.get(i).ok_or_else(|| anyhow!("--batch-dir 缺值"))?));
            }
            "--aph" => {
                i += 1;
                aph = Some(args.get(i).ok_or_else(|| anyhow!("--aph 缺值"))?.clone());
            }
            "--emit-sol" => emit_sol = true,
            "--dump-pk" => {
                i += 1;
                dump_pk = Some(PathBuf::from(args.get(i).ok_or_else(|| anyhow!("--dump-pk 缺值"))?));
            }
            "--load-pk" => {
                i += 1;
                load_pk = Some(PathBuf::from(args.get(i).ok_or_else(|| anyhow!("--load-pk 缺值"))?));
            }
            "-h" | "--help" => {
                println!(
                    "用法: gen-sol-root --batch-dir <prove-batch 产物目录> [--aph <hex32>] [--emit-sol]\n\
                     \t[--dump-pk <path> | --load-pk <path>]\n\
                     \t默认只出证+打印（约束/setup/prove/verify/RSS），--emit-sol 才写 Solidity 件\n\
                     \tSolidity 落点 = $ROOT_ZCHAIN_DIR（默认 <本仓库>/contracts/monad），绝不覆盖批量腿的 .sol\n\
                     \t--dump-pk：setup 后把 PK 压缩落盘并打印字节数（量工件大小用）\n\
                     \t--load-pk：跳过 setup，从盘读 PK 直接 prove（量冷启动下限）\n\
                     \t注意实测结论：这份 PK 670 MiB，读回+反序列化 246 s > 现场 setup 30–57 s\n\
                     \t⇒ 弹性/预热出证的正解是『每次自己跑 setup』，不是『传 PK』（§10e）"
                );
                return Ok(());
            }
            other => return Err(anyhow!("未知参数 {other}（--help）")),
        }
        i += 1;
    }
    let dir = batch_dir.ok_or_else(|| anyhow!("--batch-dir 必填（不给缺省语料是刻意的）"))?;

    // ---- 1) 真产物 → 逐手语句（BatchPlan 的 fail-closed 校验顺手复算每手 fact）----
    let po_path = dir.join("run_b/public_outputs.json");
    let po: PublicOutputs = serde_json::from_str(
        &std::fs::read_to_string(&po_path).with_context(|| format!("read {}", po_path.display()))?,
    )?;
    let program_hash = felt_hex(&po.program_hash)?;
    let output: Vec<Felt252> = po.output.iter().map(|s| felt_hex(s)).collect::<Result<_>>()?;
    let final_out = parse_final_output(&output)?;
    let stmts = final_out.statements(&program_hash)?;
    anyhow::ensure!(
        stmts.len() == final_out.k,
        "逐手语句数 {} != 公开段手数 {}",
        stmts.len(),
        final_out.k
    );
    let hands: Vec<HandEntry> = stmts
        .iter()
        .enumerate()
        .map(|(i, st)| HandEntry {
            statement: *st,
            segment: final_out.segments[i * SEGMENT_LEN..(i + 1) * SEGMENT_LEN].to_vec(),
        })
        .collect();
    let plan = BatchPlan::new(program_hash, hands)?;
    let k = plan.hands.len();

    // ---- 2) 三方对拍：宿主根 ↔ manifest ↔ 公开段尾 hi/lo（不一致直接拒绝出证）----
    let host_root = plan.keccak_batch_root()?;
    let tail = &final_out.tail;
    let joined = {
        use stark_recursion::chain::join_root_hi_lo;
        join_root_hi_lo(&tail.root_hi, &tail.root_lo)?
    };
    anyhow::ensure!(
        host_root == joined,
        "宿主 keccak 根 0x{} != 电路内回显 hi/lo 重组 0x{}",
        hex::encode(host_root),
        hex::encode(joined)
    );
    let mut cairo_fact_hex = groth16_wrap::felt::felt_to_hex(&tail.batch_fact);
    if let Ok(txt) = std::fs::read_to_string(dir.join("manifest.json")) {
        let m = Manifest::from_value(serde_json::from_str(&txt)?)?;
        anyhow::ensure!(
            m.keccak_batch_root.trim_start_matches("0x") == hex::encode(host_root),
            "manifest keccak_batch_root {} != 宿主重算 0x{}",
            m.keccak_batch_root,
            hex::encode(host_root)
        );
        anyhow::ensure!(m.k == k, "manifest k={} != 公开段手数 {k}", m.k);
        anyhow::ensure!(
            felt_hex(&m.acc_prev)? == tail.acc_prev,
            "manifest acc_prev != 公开段尾 acc_prev"
        );
        anyhow::ensure!(
            felt_hex(&m.expected_batch_fact)? == tail.batch_fact,
            "manifest expected_batch_fact != 电路内回显 batch_fact"
        );
        println!("manifest 对拍 = ✓（根/手数/acc/电路内 fact 四项逐字一致）");
        cairo_fact_hex = m.expected_batch_fact.clone();
    } else {
        println!("note: 没有 manifest.json，cairo 侧 batch_fact 直接取公开段尾回显");
    }

    // ---- 3) 终证语句（aph = 批程序哈希，除非显式覆盖）----
    let aph_felt = match &aph {
        Some(h) => felt_hex(h)?,
        None => program_hash,
    };
    let words: [u32; ROOT_OUTPUT_WORDS] = plan.leaf_output_words()?;
    let (statement, witness) =
        derive_statement(&aph_felt, &words, &tail.acc_prev, &host_root);
    host_check(&statement, &witness, &host_root).map_err(|e| anyhow!("host_check: {e}"))?;
    let circuit = RootCircuit { statement, witness };
    let publics = circuit.publics();
    anyhow::ensure!(publics.len() == 5, "RootCircuit 公开输入必须 5 个");

    println!("batch dir     = {}", dir.display());
    println!("K             = {k}（root 语句与 K 无关）");
    println!("program_hash  = {}", po.program_hash);
    println!("aph           = {}{}", groth16_wrap::felt::felt_to_hex(&aph_felt), if aph.is_none() { "（= program_hash，未显式覆盖）" } else { "" });
    println!("keccak root   = 0x{}", hex::encode(host_root));
    println!("acc_prev      = {}", groth16_wrap::felt::felt_to_hex(&tail.acc_prev));
    println!("cairo batch_fact = {cairo_fact_hex}");
    println!(
        "root  batch_fact = {}",
        groth16_wrap::felt::felt_to_hex(&fr_to_felt(&statement.batch_fact).map_err(|e| anyhow!("{e}"))?)
    );
    println!("root_output_words = {:?}（blake2s H1 摘要，8 词）", words);

    // ---- 4) 约束计数（K 无关的结构证据）----
    let t = Instant::now();
    let constraints = {
        let cs = ConstraintSystem::<Fr>::new_ref();
        circuit
            .clone()
            .generate_constraints(cs.clone())
            .map_err(|e| anyhow!("constraint synthesis: {e}"))?;
        cs.num_constraints()
    };
    let t_synthesize = t.elapsed();
    println!("constraints   = {constraints}  (synthesize {t_synthesize:?})");

    // ---- 5) 形状级密钥：seeded setup（或 --load-pk 从盘读，跳过 setup）----
    //     seeded_setup 用固定种子 ⇒ 同形状在任何机器/任何架构上得到同一份 PK/VK；
    //     --load-pk 用来量"预热池/弹性机冷启动到出证"的真实下限（setup 占整趟墙钟 59%）。
    let (pk, t_setup, pk_mode) = match &load_pk {
        Some(p) => {
            let (pk, t_read, t_dec) = load_pk_compressed(p)?;
            let dt = t_read + t_dec;
            println!(
                "load-pk       = {dt:?}  ({} ← {}；读盘 {t_read:?} + 反序列化 {t_dec:?}，setup 已跳过)",
                human_bytes(std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)),
                p.display()
            );
            (pk, dt, "load-pk")
        }
        None => {
            let t = Instant::now();
            let pk = seeded_setup(circuit.clone()).context("seeded setup")?;
            let dt = t.elapsed();
            println!(
                "setup         = {dt:?}  (RSS {:.2} GiB)",
                mib(peak_rss_bytes())
            );
            if let Some(p) = &dump_pk {
                let n = save_pk_compressed(&pk, p)?;
                println!(
                    "dump-pk       = {}（compressed，形状级一份、与 K 无关）← {}",
                    human_bytes(n as u64),
                    p.display()
                );
            }
            (pk, dt, "seeded_setup")
        }
    };

    // ---- 6) prove ----
    let t = Instant::now();
    let proof = prove_with_pk(&pk, &circuit).context("prove")?;
    let t_prove = t.elapsed();
    println!(
        "prove         = {t_prove:?}  (RSS {:.2} GiB)",
        mib(peak_rss_bytes())
    );

    // ---- 7) 本地 verify + 负例（形状错配必须被拒，别只验正例）----
    let t = Instant::now();
    let ok = verify_with_vk(&pk.vk, &publics, &proof).context("verify")?;
    let t_verify = t.elapsed();
    anyhow::ensure!(ok, "本地 verifyProof FAILED");
    let mut bad = publics;
    bad[4] += Fr::from(1u64);
    let neg = verify_with_vk(&pk.vk, &bad, &proof)?;
    anyhow::ensure!(!neg, "负例竟然通过（publics 绑定失效）");
    println!("verify        = {t_verify:?}  (正例 true / 负例 false ✓)");

    // ---- 8) 上链 calldata（452 B 固定长）----
    let pj = ProofJson::from_ark(&proof);
    let pubs_hex: [String; 5] = <[String; 5]>::try_from(fr_publics_to_hex(&publics))
        .map_err(|v| anyhow!("publics 长度 {} != 5", v.len()))?;
    let calldata = encode_settle_root_calldata(&host_root, &pj, &pubs_hex)?;
    println!(
        "settleRoot calldata = {} B (est 固定：1 证明/批，与 K 无关)",
        calldata.len()
    );

    // ---- 9) 产物（默认不写 Solidity，避免覆盖仓库已部署的批量腿 .sol）----
    let out_json = dir.join("root_wrap.json");
    let payload = serde_json::json!({
        "k": k,
        "program_hash": po.program_hash,
        "aph": groth16_wrap::felt::felt_to_hex(&aph_felt),
        "keccak_batch_root": format!("0x{}", hex::encode(host_root)),
        "acc_prev": groth16_wrap::felt::felt_to_hex(&tail.acc_prev),
        "root_output_words": words.iter().map(|w| format!("{w:#010x}")).collect::<Vec<_>>(),
        "cairo_batch_fact": cairo_fact_hex,
        "root_batch_fact": pubs_hex[4],
        "publics": pubs_hex,
        "proof": pj,
        "calldata_settle_root": format!("0x{}", hex::encode(&calldata)),
        "constraints": constraints,
        "timing_secs": {
            "synthesize": t_synthesize.as_secs_f64(),
            "setup": t_setup.as_secs_f64(),
            "prove": t_prove.as_secs_f64(),
            "verify": t_verify.as_secs_f64(),
        },
        "setup_mode": pk_mode,
        "peak_rss_bytes": peak_rss_bytes(),
        "trust_boundary": "本电路不验证 STARK；链上命题 = hash 一致性 + operator 背书；\
            逐手台账（settledFact）不在常数公开输入内，见 docs/PROVING_CAPACITY.md §5d",
    });
    std::fs::write(&out_json, serde_json::to_string_pretty(&payload)?)?;
    println!("written {}", out_json.display());

    if emit_sol {
        emit_solidity(&pk, &proof, &pubs_hex, &PathBuf::from(std::env::var("ROOT_ZCHAIN_DIR")
            .unwrap_or_else(|_| format!("{}/../contracts/monad", env!("CARGO_MANIFEST_DIR")))))?;
    }
    Ok(())
}

/// 写 `Groth16VerifierRoot.sol` + 金向量常量文件。
/// 落点由 `ROOT_ZCHAIN_DIR` 决定（默认本仓库 `contracts/monad`），
/// **文件名与批量腿逐字不同**，不会覆盖已部署的 `Groth16VerifierBatch.sol`。
fn emit_solidity(
    pk: &ark_groth16::ProvingKey<ark_bn254::Bn254>,
    proof: &ark_groth16::Proof<ark_bn254::Bn254>,
    pubs: &[String; 5],
    zchain: &Path,
) -> Result<()> {
    use std::io::Write;
    let vk = RootWrapVkHex {
        alpha: g1_to_hex(&pk.vk.alpha_g1),
        beta_evm: g2_evm(&g2_to_hex(&pk.vk.beta_g2)),
        gamma_evm: g2_evm(&g2_to_hex(&pk.vk.gamma_g2)),
        delta_evm: g2_evm(&g2_to_hex(&pk.vk.delta_g2)),
        ic: pk.vk.gamma_abc_g1.iter().map(g1_to_hex).collect(),
    };
    anyhow::ensure!(vk.ic.len() == 6, "IC len = {}（5 公开输入 ⇒ 期望 6）", vk.ic.len());

    let mut consts = String::new();
    let mut assigns = String::new();
    for (i, pt) in vk.ic.iter().enumerate() {
        consts.push_str(&format!(
            "    uint256 internal constant VK_IC{i}_X = {};\n    uint256 internal constant VK_IC{i}_Y = {};\n",
            pt[0], pt[1]
        ));
        assigns.push_str(&format!("        ic[{i}] = [VK_IC{i}_X, VK_IC{i}_Y];\n"));
    }
    let sol = VERIFIER_ROOT_TEMPLATE
        .replace("@@ALPHA_X@@", &vk.alpha[0])
        .replace("@@ALPHA_Y@@", &vk.alpha[1])
        .replace("@@BETA0@@", &vk.beta_evm[0])
        .replace("@@BETA1@@", &vk.beta_evm[1])
        .replace("@@BETA2C@@", &vk.beta_evm[2])
        .replace("@@BETA3@@", &vk.beta_evm[3])
        .replace("@@GAMMA0@@", &vk.gamma_evm[0])
        .replace("@@GAMMA1@@", &vk.gamma_evm[1])
        .replace("@@GAMMA2C@@", &vk.gamma_evm[2])
        .replace("@@GAMMA3@@", &vk.gamma_evm[3])
        .replace("@@DELTA0@@", &vk.delta_evm[0])
        .replace("@@DELTA1@@", &vk.delta_evm[1])
        .replace("@@DELTA2C@@", &vk.delta_evm[2])
        .replace("@@DELTA3@@", &vk.delta_evm[3])
        .replace("@@VK_IC_CONSTANTS@@", &consts)
        .replace("@@IC_ASSIGNMENTS@@", &assigns);
    std::fs::create_dir_all(zchain.join("src"))?;
    std::fs::create_dir_all(zchain.join("test"))?;
    let vp = zchain.join("src/Groth16VerifierRoot.sol");
    std::fs::write(&vp, &sol)?;
    println!("written {}", vp.display());

    let pa = g1_to_hex(&proof.a);
    let pb = g2_to_hex(&proof.b);
    let pc = g1_to_hex(&proof.c);
    let tp = zchain.join("test/RootWrapGolden.sol");
    let mut f = std::io::BufWriter::new(std::fs::File::create(&tp)?);
    writeln!(f, "// SPDX-License-Identifier: BUSL-1.1")?;
    writeln!(f, "pragma solidity ^0.8.24;\n")?;
    writeln!(f, "/// @notice gen-sol-root 产物（常数尺寸终证包裹，5 公开输入）。")?;
    writeln!(f, "/// @dev 由 `gen-sol-root --emit-sol` 生成，重跑字节级一致（固定种子）。")?;
    writeln!(f, "///      G2 字序 = EIP-197（虚部在前），与 Groth16VerifierRoot 的 calldata 约定同式。")?;
    writeln!(f, "library RootWrapGolden {{")?;
    writeln!(f, "    uint256 constant A0 = {};", pa[0])?;
    writeln!(f, "    uint256 constant A1 = {};", pa[1])?;
    writeln!(f, "    uint256 constant B00 = {}; // x 虚部", pb[0][1])?;
    writeln!(f, "    uint256 constant B01 = {}; // x 实部", pb[0][0])?;
    writeln!(f, "    uint256 constant B10 = {}; // y 虚部", pb[1][1])?;
    writeln!(f, "    uint256 constant B11 = {}; // y 实部", pb[1][0])?;
    writeln!(f, "    uint256 constant C0 = {};", pc[0])?;
    writeln!(f, "    uint256 constant C1 = {};", pc[1])?;
    for (i, p) in pubs.iter().enumerate() {
        writeln!(f, "    uint256 constant PUB_{i} = {p};")?;
    }
    writeln!(f, "}}")?;
    drop(f);
    println!("written {}", tp.display());
    Ok(())
}

/// EIP-197 Fp2 字序换算：ark `[[x.c0,x.c1],[y.c0,y.c1]]` → `(x.c1, x.c0, y.c1, y.c0)`。
fn g2_evm(v: &[[String; 2]; 2]) -> [String; 4] {
    [v[0][1].clone(), v[0][0].clone(), v[1][1].clone(), v[1][0].clone()]
}

/// 5 公开输入版 verifier（结构与 `gen-sol-batch` 的模板逐字同式，只把
/// `NUM_PUBS` 钉成 5、去掉 `SUB_N`——形状不同，故意不共用一个模板）。
const VERIFIER_ROOT_TEMPLATE: &str = r#"// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

/// @notice 终证语句（RootCircuit，常数尺寸）的 Groth16 verifier。
/// @dev 由 stark-recursion 的 `gen-sol-root --emit-sol` 生成，VK 来自固定种子
///      单方仪式 —— **测试网口径**；主网必须换 MPC ceremony。
///      公开输入恒为 5 个 = [aggregator_program_hash, acc_prev, root_hi, root_lo,
///      batch_fact]，**与批内手数 K 无关**（这正是与 Groth16VerifierBatch 的区别）。
///      本合约 **不验证 STARK**。
contract Groth16VerifierRoot {
    uint256 internal constant P =
        21888242871839275222246405745257275088696311157297823662689037894645226208583;

    uint256 internal constant NUM_PUBS = 5;

    uint256 internal constant VK_ALPHA1_X = @@ALPHA_X@@;
    uint256 internal constant VK_ALPHA1_Y = @@ALPHA_Y@@;
    uint256 internal constant VK_BETA2_0 = @@BETA0@@;
    uint256 internal constant VK_BETA2_1 = @@BETA1@@;
    uint256 internal constant VK_BETA2_2 = @@BETA2C@@;
    uint256 internal constant VK_BETA2_3 = @@BETA3@@;
    uint256 internal constant VK_GAMMA2_0 = @@GAMMA0@@;
    uint256 internal constant VK_GAMMA2_1 = @@GAMMA1@@;
    uint256 internal constant VK_GAMMA2_2 = @@GAMMA2C@@;
    uint256 internal constant VK_GAMMA2_3 = @@GAMMA3@@;
    uint256 internal constant VK_DELTA2_0 = @@DELTA0@@;
    uint256 internal constant VK_DELTA2_1 = @@DELTA1@@;
    uint256 internal constant VK_DELTA2_2 = @@DELTA2C@@;
    uint256 internal constant VK_DELTA2_3 = @@DELTA3@@;
@@VK_IC_CONSTANTS@@
    error PairingPrecompileFailed();
    error EcOpPrecompileFailed();
    error BadPublicInputsLength();

    function verifyProof(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[] calldata _pubSignals
    ) external view returns (bool) {
        if (_pubSignals.length != NUM_PUBS) revert BadPublicInputsLength();
        uint256[2] memory vkx = [VK_IC0_X, VK_IC0_Y];
        uint256[2][6] memory ic;
@@IC_ASSIGNMENTS@@
        uint256[2] memory q;
        for (uint256 i = 0; i < _pubSignals.length; ++i) {
            q = ic[i + 1];
            vkx = _mulAdd(vkx, _pubSignals[i], q);
        }
        return _pairingCheck(_pA, _pB, _pC, vkx);
    }

    function _mulAdd(
        uint256[2] memory p,
        uint256 s,
        uint256[2] memory q
    ) internal view returns (uint256[2] memory) {
        (bool okM, bytes memory outM) = address(0x07).staticcall(
            abi.encodePacked(q[0], q[1], s)
        );
        if (!okM || outM.length != 64) revert EcOpPrecompileFailed();
        (uint256 mx, uint256 my) = abi.decode(outM, (uint256, uint256));
        (bool okA, bytes memory outA) = address(0x06).staticcall(
            abi.encodePacked(p[0], p[1], mx, my)
        );
        if (!okA || outA.length != 64) revert EcOpPrecompileFailed();
        uint256[2] memory out;
        (out[0], out[1]) = abi.decode(outA, (uint256, uint256));
        return out;
    }

    function _pairingCheck(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[2] memory vkx
    ) internal view returns (bool) {
        bytes memory segA = abi.encodePacked(_pA[0], _neg(_pA[1]), _pB[0][0], _pB[0][1], _pB[1][0], _pB[1][1]);
        bytes memory segG = abi.encodePacked(vkx[0], vkx[1], VK_GAMMA2_0, VK_GAMMA2_1, VK_GAMMA2_2, VK_GAMMA2_3);
        bytes memory segC = abi.encodePacked(_pC[0], _pC[1], VK_DELTA2_0, VK_DELTA2_1, VK_DELTA2_2, VK_DELTA2_3);
        bytes memory segV = abi.encodePacked(VK_ALPHA1_X, VK_ALPHA1_Y, VK_BETA2_0, VK_BETA2_1, VK_BETA2_2, VK_BETA2_3);
        bytes memory input = bytes.concat(segA, segG, segC, segV);
        (bool ok, bytes memory out) = address(0x08).staticcall(input);
        if (!ok || out.length != 32) revert PairingPrecompileFailed();
        return abi.decode(out, (bool));
    }

    function _neg(uint256 v) internal pure returns (uint256) {
        unchecked {
            return v == 0 ? 0 : P - v;
        }
    }
}
"#;
