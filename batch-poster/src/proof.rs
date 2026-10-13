//! ProofSource：fold 批出证接缝。
//!
//! - [`ScriptProofSource`] 包装 `proving-tool/prove-batch.sh` 两阶段腿
//!   （阶段 A 占位链尾出证取 program_hash → 与对拍锚比对（prove-batch.sh EXPECTED_PH 行
//!   EXPECTED_PH）→ 阶段 B 真实链尾二次出证 → 电路内 batch_fact/根回显与
//!   宿主镜像逐字对拍，脚本自身 fail-closed 非零退出）；
//! - [`MockProofSource`]（feature `test-mocks`）供单测。
//!
//! **出证子进程必须有界**（`docs/PROVING_CAPACITY.md` §7 第 5 条 / 缺口 #89）：
//! 弹性（burst / spot）出证机随时可能被回收，裸 `Command::status()` 会永久挂在
//! 那里，连带把 poster 的 tick 与 status 端点一起冻住。本层的三条纪律：
//! 单次尝试墙钟上限（`ScriptProofSource::timeout`）→ 超时 **SIGKILL 整个进程组**
//! （脚本下面挂的是 cargo → prove-hand，GB 级峰值内存，只杀直接子进程等于把
//! 吃内存的那位留在场上）→ 失败仍走 `max_proof_attempts` 有界重试，耗尽即批死信、
//! 成员退回逐手驱动。
//! 出证是同步阻塞的，故经 `spawn_blocking` 跑，不占 async worker 线程。

use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::time::{Duration, Instant};

use crate::batch::FoldBatchInput;

/// 出证产物（一证一批）。
#[derive(Debug, Clone)]
pub struct ProofArtifact {
    /// 出证程序哈希（hex felt；与对拍锚核对的字段）。
    pub program_hash: String,
    /// 批 fact（hex felt）。
    pub batch_fact: String,
    /// 输出承诺（hex 32B）。
    pub output_commit: String,
    /// keccak 批根（= batch_key；与宿主派生交叉核对）。
    pub keccak_root: [u8; 32],
    /// 终证字节（Monad 工件规格：bz2 压缩形态由出证腿产出，本层透传）。
    pub proof: Vec<u8>,
    /// 每成员的 fold 公开段（17 词 hex；9 人桌迁移后批段 16→17）。
    pub outputs: Vec<Vec<String>>,
}

/// 出证接缝（daemon 经 spawn_blocking 调用；测试用 mock）。
pub trait ProofSource: Send + Sync {
    fn prove_batch<'a>(
        &'a self,
        input: &'a FoldBatchInput,
    ) -> Pin<Box<dyn std::future::Future<Output = Result<ProofArtifact, String>> + Send + 'a>>;
}

/// prove-batch.sh 包装（两阶段腿）。
///
/// 脚本用法（proving-tool/prove-batch.sh:26）：`<K> <base_hand_inputs.json>
/// <out_dir> [acc_hex]`；产物：`<out_dir>/manifest.json`（keccak_batch_root /
/// expected_batch_fact / acc_prev / statements）、`<out_dir>/run_b/proof.json`
/// （终证）、`<out_dir>/run_b/public_outputs.json`（program_hash/output）。
/// 退出码非 0 = 对拍/验证失败（fail-closed），本层原样报错。
///
/// **接线边界（骨架）**：现状脚本从 base 手输入**合成** K 手语料——
/// 队列条目（FoldStatement）→ base 输入的派生是 prove-batch.sh 侧的后续
/// 工作；本包装先按脚本现状调用并交叉核对批根/程序哈希。
pub struct ScriptProofSource {
    pub script: PathBuf,
    pub base_input: PathBuf,
    pub work_dir: PathBuf,
    /// program_hash 对拍锚（prove-batch.sh EXPECTED_PH 行；不一致 = 程序
    /// 源漂移，fail-closed 拒绝上链）。
    pub expected_program_hash: String,
    /// **单次尝试**的出证墙钟上限（`TEXAS_POSTER_PROVE_TIMEOUT_SECS`，缺省
    /// [`DEFAULT_PROVE_TIMEOUT_SECS`]）。口径按**整趟脚本**而不是 prove 段配
    /// （§7b 实测：K=8 整趟 23.81 s 而 prove 段只 6.56 s，差值全在两次
    /// `cargo run` 上）——它不是 SLA，只是"挂死 vs 丢一批压缩"的界线。
    pub timeout: Duration,
}

/// 出证单次尝试缺省上限：900 s ≈ 暖态整趟脚本（K=8 23.8 s / K=64 34.6 s）的
/// ~26–38×。装得下 §7 记的三种放大项（4 vCPU 笼内 1.5–3× 墙钟、树被改过后的
/// 首次 cargo +27.7 s、弹性机冷启动），又不至于让一个挂死的批无限期占住
/// `batch-k{K}` 目录和工作线程。**不要设 0**（config 侧把 0 当非法回落缺省）。
pub const DEFAULT_PROVE_TIMEOUT_SECS: u64 = 900;

/// 出证轮询步长：200 ms 对 24–140 s 的作业是 120–700 次唤醒，开销可忽略。
const PROVE_POLL: Duration = Duration::from_millis(200);

/// 杀**整个进程组**（pgid == 直接子进程 pid，见 [`spawn_in_new_process_group`]）。
/// 非 unix 平台退化为只杀直接子进程（本仓部署形态只有 macOS 开发 / Linux 生产）。
#[cfg(unix)]
fn kill_process_group(pid: u32) {
    // SAFETY: kill(2) 对负 pid 就是"杀进程组"，无共享状态；返回值不用于判定
    // （进程可能已自行退出，ESRCH 属正常终态）。
    let rc = unsafe { libc::kill(-(pid as libc::pid_t), libc::SIGKILL) };
    if rc != 0 {
        let err = std::io::Error::last_os_error();
        // ESRCH = 组已空（脚本自己走完了），其余错误要说出来：静默失败的
        // 杀进程 = 内存没回收而没人知道。
        if err.raw_os_error() != Some(libc::ESRCH) {
            eprintln!("[batch-poster] 警告: SIGKILL 进程组 pgid={pid} 失败: {err}");
        }
    }
}

#[cfg(not(unix))]
fn kill_process_group(_pid: u32) {
    // 非 unix 没有"按 pid 杀组"的稳定 API，而本仓的部署形态只有 macOS 开发与
    // Linux 生产（两者都走上面那条），所以这里刻意**不做**而不是假装做：
    // 真要在 Windows 上出证，超时逻辑仍然成立（返回 Err），只是子进程可能残留。
    eprintln!("[batch-poster] 警告: 本平台无法回收出证子进程组，超时后可能残留占用内存的进程");
}

/// 让子进程自成一进程组：`process_group(0)` ⇒ 子的 pgid == 子的 pid，
/// 于是 `kill(-pid)` 精确覆盖"脚本 + 它起的所有后代"，且**不会**误杀 poster 自己。
#[cfg(unix)]
fn spawn_in_new_process_group(cmd: &mut std::process::Command) {
    use std::os::unix::process::CommandExt as _;
    cmd.process_group(0);
}

#[cfg(not(unix))]
fn spawn_in_new_process_group(_cmd: &mut std::process::Command) {}

/// 跑一次出证脚本，带单次尝试超时；成功返回 `Ok(())`，任何失败（含超时）
/// 返回带原因的 `Err`。与 [`ScriptProofSource::prove_batch`] 分开的理由只有一个：
/// 它可以被同步单测直接调用（不需要 tokio 运行时，也不需要真出证 24 s）。
fn run_script_bounded(
    script: &Path,
    base_input: &Path,
    out_dir: &Path,
    k: usize,
    acc_prev: &str,
    timeout: Duration,
) -> Result<(), String> {
    // 脚本用法（prove-batch.sh:26）：`<K> <base> <out_dir> [acc_hex]`
    let mut cmd = std::process::Command::new(script);
    cmd.arg(k.to_string())
        .arg(base_input)
        .arg(out_dir)
        .arg(acc_prev.trim());
    spawn_in_new_process_group(&mut cmd);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("prove-batch.sh 启动失败: {e}"))?;
    let pid = child.id();
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if status.success() {
                    return Ok(());
                }
                return Err(format!(
                    "prove-batch.sh 退出码 {status}（对拍/验证失败，fail-closed）"
                ));
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    kill_process_group(pid);
                    // 必须 reap，否则留僵尸；杀组后再 wait 不会长时间阻塞。
                    let _ = child.wait();
                    return Err(format!(
                        "prove-batch.sh 超时 {} s 未返回，已 SIGKILL 进程组 pgid={pid}；\
                         半截产物留在 {}（下轮重试原地覆盖）",
                        timeout.as_secs(),
                        out_dir.display()
                    ));
                }
                std::thread::sleep(PROVE_POLL);
            }
            Err(e) => {
                kill_process_group(pid);
                let _ = child.wait();
                return Err(format!("prove-batch.sh 等待失败: {e}"));
            }
        }
    }
}


impl ScriptProofSource {
    fn parse_hex32(s: &str) -> Result<[u8; 32], String> {
        let raw = s.trim().trim_start_matches("0x");
        let bytes = hex::decode(raw).map_err(|e| format!("hex32 解码失败: {e}"))?;
        bytes.try_into().map_err(|_| "hex32 长度非 32B".to_string())
    }

    fn parse_manifest(&self, dir: &Path) -> Result<(String, String), String> {
        let manifest: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(dir.join("manifest.json")).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let root = manifest["keccak_batch_root"]
            .as_str()
            .ok_or("manifest 缺 keccak_batch_root")?
            .to_string();
        let fact = manifest["expected_batch_fact"]
            .as_str()
            .ok_or("manifest 缺 expected_batch_fact")?
            .to_string();
        Ok((root, fact))
    }

    fn parse_public_outputs(&self, dir: &Path) -> Result<(String, Vec<serde_json::Value>), String> {
        let v: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(dir.join("run_b").join("public_outputs.json"))
                .map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        // prove-hand 的 `0x{:x}` 会吞前导零（0x0397… 印成 0x3977…）——
        // 钉扎/比对一律 64 位补零口径（prove-batch.sh 同口径）。
        let ph = v["program_hash"]
            .as_str()
            .ok_or("public_outputs 缺 program_hash")?
            .trim()
            .trim_start_matches("0x")
            .to_lowercase();
        let ph = format!("0x{:0>64}", ph);
        let output = v["output"]
            .as_array()
            .cloned()
            .ok_or("public_outputs 缺 output")?;
        Ok((ph, output))
    }
}

impl ProofSource for ScriptProofSource {
    fn prove_batch<'a>(
        &'a self,
        input: &'a FoldBatchInput,
    ) -> Pin<Box<dyn std::future::Future<Output = Result<ProofArtifact, String>> + Send + 'a>> {
        Box::pin(async move {
            let k = input.statements.len();
            let out_dir = self.work_dir.join(format!("batch-k{k}"));
            std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
            // 出证是同步阻塞的重活（24–140 s + GB 级内存），放 spawn_blocking：
            // 直接在 async 任务里等会占住 worker 线程，把同一运行时上的 tick
            // 循环与 status 观测端点一起冻住（弹性路线下作业更久，这条从"难看"
            // 升级成"故障"）。
            let script = self.script.clone();
            let base_input = self.base_input.clone();
            let acc_prev = input.acc_prev.trim().to_string();
            let timeout = self.timeout;
            let spawn_dir = out_dir.clone();
            let spawn = tokio::task::spawn_blocking(move || {
                run_script_bounded(&script, &base_input, &spawn_dir, k, &acc_prev, timeout)
            });
            match spawn.await {
                Ok(res) => res?,
                Err(e) => {
                    return Err(format!(
                        "出证任务被取消/panic（poster 运行时侧异常，非脚本失败）: {e}"
                    ));
                }
            }
            let (root_hex, batch_fact) = self.parse_manifest(&out_dir)?;
            let (program_hash, output) = self.parse_public_outputs(&out_dir)?;
            // 对拍锚：program_hash 与钉扎值一致（prove-batch.sh EXPECTED_PH 行同值口径）。
            if !program_hash.eq_ignore_ascii_case(&self.expected_program_hash) {
                return Err(format!(
                    "program_hash {program_hash} != 钉扎 {}（程序源漂移，拒绝上链）",
                    self.expected_program_hash
                ));
            }
            // 批根交叉核对：脚本宿主派生 vs poster 宿主派生（同一
            // keccak_batch_root 公式）。
            let root = Self::parse_hex32(&root_hex)?;
            let host_root = crate::batch::compute_batch_key(&input.statements)?;
            if root != host_root {
                return Err("keccak 批根两宿主不一致（fail-closed）".into());
            }
            // proof.json 原文透传（bz2 压缩规格由出证腿升级时落地）。
            let proof = std::fs::read(out_dir.join("run_b").join("proof.json"))
                .map_err(|e| format!("proof.json 读取失败: {e}"))?;
            // 每成员 17 词 fold 公开段（9 人桌迁移后批段 16→17；输出布局
            // = [头词 17K+4] ++ 17×K 段 ++ [acc, hi, lo, batch_fact]，
            // 见 proving-tool/output/settlement-batch/README.md——结构化
            // 校验 fail-closed，不再按「整除段长」弱假设切分）。
            let words: Vec<String> = output
                .iter()
                .map(|w| w.as_str().unwrap_or_default().to_string())
                .collect();
            let seg = 17usize;
            let tail = 4usize;
            let expected_len = 1 + seg * k + tail;
            if words.len() != expected_len {
                return Err(format!(
                    "公开段词数 {} ≠ 预期 {expected_len}（1 头 + {seg}×{k} 段 + {tail} 尾；电路布局漂移，fail-closed）",
                    words.len()
                ));
            }
            let outputs = words[1..1 + seg * k]
                .chunks(seg)
                .map(|c| c.to_vec())
                .collect();
            // 输出承诺（stark_recursion::onchain::output_commit 同式由脚本
            // 侧给出；骨架以批根哈希占位字段，信封落盘时由 zchain 复核）。
            let output_commit = format!("0x{}", hex::encode(root));
            Ok(ProofArtifact {
                program_hash,
                batch_fact,
                output_commit,
                keccak_root: root,
                proof,
                outputs,
            })
        })
    }
}

#[cfg(feature = "test-mocks")]
use std::sync::Arc;
/// 测试 mock（feature `test-mocks`）：即时出证 + 调用计数（崩溃恢复测试
/// 断言「重启后不重复出证」）。
#[cfg(feature = "test-mocks")]
use std::sync::atomic::{AtomicUsize, Ordering};

#[cfg(feature = "test-mocks")]
pub struct MockProofSource {
    pub expected_program_hash: String,
    pub calls: Arc<AtomicUsize>,
}

#[cfg(feature = "test-mocks")]
impl MockProofSource {
    pub fn new(expected_program_hash: &str) -> Self {
        Self {
            expected_program_hash: expected_program_hash.to_string(),
            calls: Arc::new(AtomicUsize::new(0)),
        }
    }

    pub fn call_count(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

#[cfg(feature = "test-mocks")]
impl ProofSource for MockProofSource {
    fn prove_batch<'a>(
        &'a self,
        input: &'a FoldBatchInput,
    ) -> Pin<Box<dyn std::future::Future<Output = Result<ProofArtifact, String>> + Send + 'a>> {
        Box::pin(async move {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let keccak_root = crate::batch::compute_batch_key(&input.statements)?;
            let outputs = input
                .statements
                .iter()
                .map(|s| {
                    (0..18)
                        .map(|i| {
                            if i == 5 {
                                s.hand_binding.clone()
                            } else {
                                format!("0x{:x}", i as u64 + s.fact.len() as u64)
                            }
                        })
                        .collect()
                })
                .collect();
            Ok(ProofArtifact {
                program_hash: self.expected_program_hash.clone(),
                batch_fact: format!("0x{}", hex::encode(keccak_root)),
                output_commit: format!("0x{}", hex::encode(keccak_root)),
                keccak_root,
                proof: b"mock-proof-bytes".to_vec(),
                outputs,
            })
        })
    }
}

/// Dual 路合约入口名映射（STARKNET_DAPV_SETTLE_ENTRY 取值域 → 入口函数；
/// `texas/src/starknet/config.rs:63-77`）。未知/缺省 → v2 稳定入口。
pub fn dual_settle_entry_name(dapv_entry: Option<&str>) -> &'static str {
    match dapv_entry.unwrap_or("v2") {
        "proved_private" => "verify_and_settle_dapv_proved_private",
        "snip36" => "verify_and_settle_dapv_stark_private_v3",
        "combined" => "verify_and_settle_dapv_combined_private",
        _ => "verify_and_settle_dapv_stark_private_v2",
    }
}

/// fold 批入口名（poker_contracts/src/poker_dual_settlement.cairo:255）。
pub const FOLD_SETTLE_ENTRY: &str = "verify_and_settle_dapv_fold_private";

#[cfg(test)]
mod tests {
    use super::*;

    /// prove-hand 的 `0x{:x}` 吞前导零——parse_public_outputs 必须补零到
    /// 64 位再回传（否则对拍把 0x3977… 与钉扎 0x0397… 判成漂移，2026-10-01
    /// 真跑实测连烧 6 次出证）。
    #[test]
    fn parse_public_outputs_pads_leading_zero_hash() {
        let dir = std::env::temp_dir().join(format!("bp-ph-pad-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("run_b")).unwrap();
        std::fs::write(
            dir.join("run_b").join("public_outputs.json"),
            r#"{"program_hash":"0x3977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d","output":["0x26"]}"#,
        )
        .unwrap();
        let src = ScriptProofSource {
            script: std::path::PathBuf::from("/nonexistent"),
            base_input: std::path::PathBuf::from("/nonexistent"),
            work_dir: dir.clone(),
            expected_program_hash:
                "0x03977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d".into(),
            timeout: Duration::from_secs(DEFAULT_PROVE_TIMEOUT_SECS),
        };
        let (ph, output) = src.parse_public_outputs(&dir).unwrap();
        assert_eq!(
            ph,
            "0x03977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d"
        );
        assert_eq!(output.len(), 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn dapv_entry_name_mapping() {
        assert_eq!(
            dual_settle_entry_name(None),
            "verify_and_settle_dapv_stark_private_v2"
        );
        assert_eq!(
            dual_settle_entry_name(Some("v2")),
            "verify_and_settle_dapv_stark_private_v2"
        );
        assert_eq!(
            dual_settle_entry_name(Some("snip36")),
            "verify_and_settle_dapv_stark_private_v3"
        );
        assert_eq!(
            dual_settle_entry_name(Some("proved_private")),
            "verify_and_settle_dapv_proved_private"
        );
        assert_eq!(
            dual_settle_entry_name(Some("combined")),
            "verify_and_settle_dapv_combined_private"
        );
        assert_eq!(
            dual_settle_entry_name(Some("junk")),
            "verify_and_settle_dapv_stark_private_v2"
        );
    }
}

/// 出证子进程有界性（缺口 #89：走弹性出证前的必修项）。
///
/// 只测 `run_script_bounded` 这一层——它是同步函数，**不需要 tokio 运行时也不需要
/// 真出证 24 s**，所以这三条是毫秒级断言，不会被 `--test-threads` 与负载污染。
/// `#[cfg(unix)]`：按进程组杀是 unix 语义，而开发与生产（macOS/Linux）都在
/// unix 侧，**不是**被门控掉的测试。
#[cfg(all(test, unix))]
mod bounded_prove_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// 临时目录（每个用例独立，按 pid+名字区分，避免并发用例互踩）。
    fn tmp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bp-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 写一个 bash 出证桩：args 顺序与 prove-batch.sh 一致
    /// （`$1`=K `$2`=base `$3`=out_dir `$4`=acc）。
    fn stub(name: &str, dir: &Path, body: &str) -> PathBuf {
        let p = dir.join(name);
        std::fs::write(&p, format!("#!/usr/bin/env bash\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    fn alive(pid: i32) -> bool {
        // signal 0 只做存在性探测，不投递任何东西。
        unsafe { libc::kill(pid, 0) == 0 }
    }

    /// 核心一条：挂死的出证脚本必须在超时后**连孙子进程一起**被回收。
    ///
    /// 桩脚本 `trap '' TERM INT` + 后台 `sleep`，因此：① 忽略信号，只有 SIGKILL
    /// 能杀；② 真正的内存占用者是它下面的那个后代（真形态里是 cargo → prove-hand，
    /// 峰值 GB 级）。只杀直接子进程的话，下面那位会继续吃内存并占住出证目录——
    /// 这正是弹性/spot 机器被回收时最坏的一种残留。
    #[test]
    fn prove_timeout_kills_whole_process_group() {
        let dir = tmp("timeout");
        let out = dir.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let script = stub(
            "hang.sh",
            &dir,
            r#"trap '' TERM INT
echo $$ > "$3/pids.txt"
sleep 60 &
echo $! >> "$3/pids.txt"
wait"#,
        );

        let started = Instant::now();
        let res = run_script_bounded(
            &script,
            Path::new("/unused-base.json"),
            &out,
            8,
            "0x0",
            Duration::from_millis(400),
        );
        let elapsed = started.elapsed();

        let err = res.expect_err("挂死的出证脚本必须被超时判失败");
        assert!(err.contains("超时"), "报错要写明是超时，实际: {err}");
        // 这里**不**断言绝对秒数：本机上 400 ms 的档在空闲时 ~0.4 s 返回，但在有
        // 并发负载（实测本机曾有 0% idle：android emulator 130% CPU）下 spawn 与
        // 轮询本身就会被压到几秒——那台机的忙闲不是这条测试要验的命题（§7 的
        // 容量口径同一条纪律：负载会把计时污染成"假回归"）。要验的是**上限生效**，
        // 所以下面只要求"没有跑满脚本自己的 60 s"。
        assert!(
            elapsed < Duration::from_secs(30),
            "超时上限没生效（等了 {elapsed:?}，而桩脚本要睡 60 s）"
        );

        // 读回桩脚本登记的 pid（脚本本体 + 它的后台孙子）。
        let pids: Vec<i32> = {
            let deadline = Instant::now() + Duration::from_secs(20);
            loop {
                if let Ok(s) = std::fs::read_to_string(out.join("pids.txt")) {
                    let v: Vec<i32> = s
                        .lines()
                        .filter_map(|l| l.trim().parse().ok())
                        .filter(|p: &i32| *p > 0)
                        .collect();
                    if v.len() == 2 {
                        break v;
                    }
                }
                assert!(
                    Instant::now() < deadline,
                    "桩脚本 20 s 内没登记到两个 pid（负载下连 bash 起不来；这不是被测缺陷）"
                );
                std::thread::sleep(Duration::from_millis(100));
            }
        };
        assert_eq!(pids.len(), 2, "形态应为「脚本 + 孙子」");

        // 两个都必须死。SIGKILL 后内核回收子进程需要一个极短窗口，轮询而不是断言瞬时。
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let still_alive: Vec<i32> = pids.iter().copied().filter(|p| alive(*p)).collect();
            if still_alive.is_empty() {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "超时后仍有出证进程存活 {still_alive:?}（只杀了直接子进程？）"
            );
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 反向对照：快速成功**不能**被判超时（否则上面那条只是"什么都会失败"）。
    /// 这条也是防止把 poll/轮询写反的那种假绿——上一条测的是"该杀的杀了"，
    /// 这一条测的是"不该杀的没杀"。
    #[test]
    fn prove_quick_success_is_not_killed() {
        let dir = tmp("quick-ok");
        let out = dir.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let script = stub(
            "ok.sh",
            &dir,
            r#"printf 'K=%s acc=%s\n' "$1" "$4" > "$3/ran.txt"
exit 0"#,
        );
        run_script_bounded(
            &script,
            Path::new("/unused-base.json"),
            &out,
            4,
            "0x1234",
            Duration::from_secs(30),
        )
        .expect("快速成功不应失败");
        let ran = std::fs::read_to_string(out.join("ran.txt")).unwrap();
        // 参数接线口径：$1=K、$4=acc（与 prove-batch.sh:26 用法一致）。
        assert!(ran.contains("K=4"), "K 没传到位: {ran}");
        assert!(ran.contains("acc=0x1234"), "acc 没传到位: {ran}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// fail-closed 语义没变：非零退出仍报"退出码"，而不是被当成超时。
    #[test]
    fn prove_nonzero_exit_is_fail_closed_not_timeout() {
        let dir = tmp("nonzero");
        let out = dir.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let script = stub("fail.sh", &dir, "exit 3");
        let err = run_script_bounded(
            &script,
            Path::new("/unused-base.json"),
            &out,
            1,
            "0x0",
            Duration::from_secs(30),
        )
        .expect_err("非零退出必须失败");
        assert!(err.contains("退出码"), "应报退出码，实际: {err}");
        assert!(!err.contains("超时"), "不应误报成超时: {err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 脚本自身起不来（路径不存在）：报错而不是永久等待。
    #[test]
    fn prove_missing_script_fails_fast() {
        let dir = tmp("missing");
        let err = run_script_bounded(
            Path::new("/nonexistent/prove-batch.sh"),
            Path::new("/nonexistent/base.json"),
            &dir,
            1,
            "0x0",
            Duration::from_secs(30),
        )
        .expect_err("缺脚本必须失败");
        assert!(err.contains("启动失败"), "应报启动失败，实际: {err}");
    }
}
