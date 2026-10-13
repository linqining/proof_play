//! 服务端 EVM 本地签名（EIP-155 legacy 交易）——Monad 出金腿的公链补丁。
//!
//! **为什么需要这一层（2026-10-12 实测，不是推测）**：出金腿原先只会
//! `eth_sendTransaction`，把签名交给 RPC 节点。本地 anvil 有解锁账户，所以
//! 那条路在开发机上一直是通的；但公共 Monad 测试网节点**不提供签名能力**：
//! - `eth_accounts` → `[]`
//! - `eth_sendTransaction` → `-32601 Method not found`
//!
//! 于是部署到公网测试网后，`payoutNative` 每次都是 RPC 报错 → `PayoutFail::Chain`
//! → 托管执行器有界重试耗尽 → note 已烧、款永不付。钱那条腿在公网链上是
//! **结构性坏**，不是概率性失败。
//!
//! 本模块补的就是"自己签"这一半：本地组装 EIP-155 legacy 交易、secp256k1
//! 签名（low-s 规范化）、RLP 编码，交给 `eth_sendRawTransaction`。之所以选
//! legacy 而不是 EIP-1559：公网测试网当下就在收 legacy——实测最近 41 个区块里
//! 45 笔 `type=0x0`，其中一笔 `v=0x4f61`（= 10143×2+35+1，正是本模块产出的形态）。
//!
//! **上游已有一份同类实现，为什么不直接复用**（决定权在用户，别顺手改接线）：
//! `zchain/monad-settlement::signer`（+ `evm_txmgr`：nonce 账本 / fee bump /
//! 在途保序 / 与 Go op-service 逐字节对拍）就是这件事的正解，且 low-s 与
//! "广播体只 9 项"这两条口径来自它在 Monad 测试网上的真实 probe。但本仓按
//! git tag `appchain-sdk-v0.1`（2026-09-17）依赖 zchain，`git ls-tree` 实测该
//! tag **不含** `monad-settlement/`（0 个文件），要用它得先重打 tag 或切 path
//! 依赖。所以这里先落一份**语义与之对齐**的最小实现（low-s + parity 翻转、
//! 整数最短编码、9 项广播体），并把 `monad_bridge` 的签名接缝留在一个函数里，
//! 上游接线定了就换掉、调用方零改动。
//!
//! 密钥面纪律（与 `scripts/deploy_wrap_monad.sh` 同一约定）：
//! - 私钥只从文件读：`MONAD_PAYOUT_KEY_FILE` → 缺省
//!   `~/.config/proof-play/monad_testnet_operator.key`（单行 hex，可带 0x）；
//! - 文件必须 0600（组/其他可读即拒绝启用这条腿）——2026-10-12 那次 `/tmp`
//!   被清导致运营方私钥丢失之后，运维口径就是"ops key 不落 /tmp、不进 git、
//!   不进前端"，权限门是这条口径的代码化；
//! - 派生地址必须等于配置的打款账户（`MONAD_PAYOUT_OPERATOR` /
//!   `STARKNET_OPERATOR_ADDRESS`），不等就拒绝签名：拿另一把钥匙签出金，
//!   等于把合约支付口（`onlyOutbox`）指向一个没人认领的地址；
//! - 私钥绝不写日志、绝不进错误串（Debug 实现只打地址）。

use std::io::Read as _;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use secp256k1::ecdsa::Signature;
use secp256k1::{Message, PublicKey, Secp256k1, SecretKey};
use sha3::Digest as _;

/// 缺省运营方密钥文件（与部署/结算脚本 `MONAD_KEY_FILE` 同一默认值——一条链上
/// 运营方只该有一把钥匙，两处默认值不同就是"部署用的是 A、出金签名的却是 B"
/// 这种事故的原料）。
pub const DEFAULT_OPERATOR_KEY_PATH: &str = ".config/proof-play/monad_testnet_operator.key";

/// env：显式指定出金签名密钥文件（优先级高于缺省路径）。
pub const KEY_FILE_ENV: &str = "MONAD_PAYOUT_KEY_FILE";

// ---------------------------------------------------------------------------
// RLP（最小实现：只覆盖 legacy 交易需要的 string/list 两种编码）
// ---------------------------------------------------------------------------

/// 去掉大端整数的前导零（RLP 要求整数以"最短"形式编码；0 → 空串）。
#[must_use]
pub fn trim_leading_zeros(bytes: &[u8]) -> &[u8] {
    let first = bytes.iter().position(|&b| b != 0).unwrap_or(bytes.len());
    &bytes[first..]
}

/// RLP 头部：`short_tag + len`（len < 56）或 `short_tag + 55 + lenlen` + len 的最短大端。
fn rlp_header(len: usize, short_tag: u8) -> Vec<u8> {
    if len < 56 {
        return vec![short_tag + len as u8];
    }
    let binding = len.to_be_bytes();
    let be = trim_leading_zeros(&binding);
    let mut out = vec![short_tag + 55 + be.len() as u8];
    out.extend_from_slice(be);
    out
}

/// RLP 字节串（单字节且 < 0x80 时就是它自己）。
#[must_use]
pub fn rlp_bytes(input: &[u8]) -> Vec<u8> {
    if input.len() == 1 && input[0] < 0x80 {
        return vec![input[0]];
    }
    let mut out = rlp_header(input.len(), 0x80);
    out.extend_from_slice(input);
    out
}

/// RLP 列表：入参是**已各自编码好**的元素拼接成的 payload（与上游 rlp 模块同形状）。
#[must_use]
pub fn rlp_list_payload(payload: &[u8]) -> Vec<u8> {
    let mut out = rlp_header(payload.len(), 0xc0);
    out.extend_from_slice(payload);
    out
}

/// 整数字段（nonce / gasPrice / gas / value / v / chainId / r / s）的 RLP 形式。
fn rlp_int<T: Into<u128>>(value: T) -> Vec<u8> {
    let v: u128 = value.into();
    rlp_bytes(trim_leading_zeros(&v.to_be_bytes()))
}

/// 32 字节大端（r/s）的**整数**编码：前导零必须剥掉。
///
/// 上游 `monad-settlement` 这里直接用 `encode_bytes(&compact[..32])`（保留
/// 前导零）。节点解码整数时会拒绝非最短形式，故此处取规范口径。
fn rlp_scalar(bytes: &[u8; 32]) -> Vec<u8> {
    rlp_bytes(trim_leading_zeros(bytes))
}

fn keccak256(bytes: &[u8]) -> [u8; 32] {
    sha3::Keccak256::digest(bytes).into()
}

// ---------------------------------------------------------------------------
// 交易本体
// ---------------------------------------------------------------------------

/// 一笔 EIP-155 legacy 交易的字段（出金腿只需要 to+data，value 恒 0）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LegacyTx {
    pub nonce: u64,
    pub gas_price: u128,
    pub gas_limit: u64,
    pub to: [u8; 20],
    pub value: u128,
    pub data: Vec<u8>,
    pub chain_id: u64,
}

/// 签名摘要域的前 6 项（EIP-155：广播体与待签列表共用，杜绝两处漂移）。
fn tx_items_6(tx: &LegacyTx) -> Vec<u8> {
    let mut payload = Vec::new();
    payload.extend_from_slice(&rlp_int(tx.nonce));
    payload.extend_from_slice(&rlp_int(tx.gas_price));
    payload.extend_from_slice(&rlp_int(tx.gas_limit));
    payload.extend_from_slice(&rlp_bytes(&tx.to));
    payload.extend_from_slice(&rlp_int(tx.value));
    payload.extend_from_slice(&rlp_bytes(&tx.data));
    payload
}

impl LegacyTx {
    /// 待签列表：`[6 字段, chainId, 0, 0]`（EIP-155）。
    #[must_use]
    pub fn signing_payload(&self) -> Vec<u8> {
        let mut payload = tx_items_6(self);
        payload.extend_from_slice(&rlp_int(self.chain_id));
        payload.extend_from_slice(&rlp_int(0u64));
        payload.extend_from_slice(&rlp_int(0u64));
        rlp_list_payload(&payload)
    }

    /// 待签摘要 = keccak256(signing_payload)。
    #[must_use]
    pub fn signing_hash(&self) -> [u8; 32] {
        keccak256(&self.signing_payload())
    }

    /// 已签名交易的 RLP 体（`eth_sendRawTransaction` 的入参字节）。
    ///
    /// **广播体只有 9 项** = `[6 字段, v, r, s]`；chainId 与两个占位零只进
    /// 签名摘要，多塞 3 项就是 `Transaction decoding error`（上游在 Monad
    /// 测试网 probe 实测抓出的布局错误，见模块头）。
    #[must_use]
    pub fn raw_encode(&self, v: u128, r: &[u8; 32], s: &[u8; 32]) -> Vec<u8> {
        let mut payload = tx_items_6(self);
        payload.extend_from_slice(&rlp_int(v));
        payload.extend_from_slice(&rlp_scalar(r));
        payload.extend_from_slice(&rlp_scalar(s));
        rlp_list_payload(&payload)
    }
}

/// 一次签名的产物：原始交易字节 + 其 keccak 交易哈希（节点返回值可对拍）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedTx {
    pub raw: Vec<u8>,
    pub hash: [u8; 32],
}

// ---------------------------------------------------------------------------
// 签名器
// ---------------------------------------------------------------------------

/// 一把运营方 EVM 私钥 + 它的派生地址 + 本进程的 nonce 缓存。
pub struct EvmSigner {
    secret: SecretKey,
    address: [u8; 20],
    /// 最近一笔已分配的 nonce（None = 本进程还没签过 / 已被判失效）。
    last_nonce: Mutex<Option<u64>>,
}

impl std::fmt::Debug for EvmSigner {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // 永不打印私钥材料。
        f.debug_struct("EvmSigner")
            .field("address", &hex::encode(self.address))
            .finish()
    }
}

impl EvmSigner {
    /// 从 32 字节私钥构造（同时派生地址）。
    pub fn from_secret_bytes(secret: &[u8; 32]) -> Result<Self, String> {
        let sk = SecretKey::from_slice(secret).map_err(|e| format!("invalid operator key: {e}"))?;
        Ok(Self {
            secret: sk,
            address: address_from_secret(&sk),
            last_nonce: Mutex::new(None),
        })
    }

    /// 单行 hex（可带 `0x`、可含首尾空白/换行）→ 签名器。
    pub fn from_key_hex(raw: &str) -> Result<Self, String> {
        let digits = raw.trim().strip_prefix("0x").unwrap_or(raw.trim());
        let bytes = hex::decode(digits.trim()).map_err(|e| format!("operator key hex: {e}"))?;
        if bytes.len() != 32 {
            return Err(format!(
                "operator key must be 32 bytes, got {}",
                bytes.len()
            ));
        }
        let mut arr = [0u8; 32];
        arr.copy_from_slice(&bytes);
        Self::from_secret_bytes(&arr)
    }

    /// 从文件读私钥并做权限门：组/其他可读 = 拒绝（0600 是运维口径的代码化）。
    pub fn from_key_file(path: &std::path::Path) -> Result<Self, String> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(path)
                .map_err(|e| format!("operator key stat {}: {e}", path.display()))?
                .permissions()
                .mode();
            if mode & 0o077 != 0 {
                return Err(format!(
                    "operator key {} is group/world-readable (mode {:o}) — chmod 600 it",
                    path.display(),
                    mode & 0o777
                ));
            }
        }
        let mut buf = String::new();
        std::fs::File::open(path)
            .map_err(|e| format!("operator key open {}: {e}", path.display()))?
            .read_to_string(&mut buf)
            .map_err(|e| format!("operator key read {}: {e}", path.display()))?;
        Self::from_key_hex(&buf).map_err(|e| format!("{}: {e}", path.display()))
    }

    /// 按环境构造：`MONAD_PAYOUT_KEY_FILE` → `~/.config/proof-play/…`。
    ///
    /// `Ok(None)` = **没有配签名钥匙**（不是错误，调用方据此决定降级）；
    /// `Err` = 文件存在但不可用（权限过松 / 形状不对），必须显式报错——
    /// "有钥匙但读坏了"绝不能当成"没钥匙"悄悄走下去，那样出金会一直显示
    /// simulated 而运维以为在真打款。
    pub fn from_env() -> Result<Option<Self>, String> {
        let path = match std::env::var(KEY_FILE_ENV) {
            Ok(s) if !s.trim().is_empty() => PathBuf::from(s.trim()),
            _ => {
                let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
                PathBuf::from(home).join(DEFAULT_OPERATOR_KEY_PATH)
            }
        };
        if !path.exists() {
            return Ok(None);
        }
        Self::from_key_file(&path).map(Some)
    }

    #[must_use]
    pub fn address(&self) -> [u8; 20] {
        self.address
    }

    /// 签一笔交易：返回原始字节与交易哈希。
    pub fn sign(&self, tx: &LegacyTx) -> Result<SignedTx, String> {
        if tx.chain_id == 0 {
            return Err("sign refused: chain id unresolved (eth_chainId)".to_string());
        }
        let secp = Secp256k1::new();
        let hash = tx.signing_hash();
        let msg = Message::from_digest(hash);
        let sig = secp.sign_ecdsa_recoverable(&msg, &self.secret);
        let (recid, compact) = sig.serialize_compact();
        let (recid, compact) = normalize_low_s(recid, compact)?;
        let parity = u128::try_from(recid).map_err(|e| format!("recovery id: {e}"))?;
        let v = 35 + u128::from(tx.chain_id) * 2 + parity;
        let r: [u8; 32] = compact[..32].try_into().expect("32 bytes");
        let s: [u8; 32] = compact[32..].try_into().expect("32 bytes");
        let raw = tx.raw_encode(v, &r, &s);
        let hash = keccak256(&raw);
        Ok(SignedTx { raw, hash })
    }

    /// 打款账户必须就是这把钥匙（见模块头的理由）。
    pub fn assert_signer_is(&self, operator: &[u8; 20]) -> Result<(), String> {
        if &self.address == operator {
            Ok(())
        } else {
            Err(format!(
                "payout operator 0x{} ≠ signing key address 0x{} — fix MONAD_PAYOUT_OPERATOR \
                 or MONAD_PAYOUT_KEY_FILE (refusing to sign payouts with the wrong key)",
                hex::encode(operator),
                hex::encode(self.address)
            ))
        }
    }

    /// 取本轮要用的 nonce：链上 `latest` 与本地账本取大者，并记为本轮已分配。
    pub fn next_nonce(&self, onchain: u64) -> u64 {
        let mut guard = self.nonce_guard();
        let nonce = pick_nonce(onchain, *guard);
        *guard = Some(nonce);
        nonce
    }

    /// 提交被节点拒绝：清掉账本，下一轮重新以链上值起算（否则会卡在同一个
    /// 永远 "nonce too low" 的计数上）。
    pub fn forget_nonce(&self) {
        *self.nonce_guard() = None;
    }

    fn nonce_guard(&self) -> MutexGuard<'_, Option<u64>> {
        self.last_nonce.lock().unwrap_or_else(|p| p.into_inner())
    }
}

/// low-s 规范化（EIP-2）：s 落在上半区时翻成 `n - s`，同时恢复位奇偶翻转。
///
/// libsecp256k1 的 recoverable 签名通常已是 low-s，但**资金腿不靠"通常"**：
/// 上游 `monad-settlement` 就是被真实节点的高-s 拒绝教育过，这里同口径。
/// 返回 `(recovery_id, compact)`，recovery_id 已含翻转后的 parity。
fn normalize_low_s(
    recid: secp256k1::ecdsa::RecoveryId,
    compact: [u8; 64],
) -> Result<(i32, [u8; 64]), String> {
    let mut fixed = Signature::from_compact(&compact).map_err(|e| format!("sig parse: {e}"))?;
    fixed.normalize_s();
    let normalized = fixed.serialize_compact();
    let flipped = normalized != compact;
    let id = recid.to_i32();
    Ok((if flipped { id ^ 1 } else { id }, normalized))
}

/// nonce 决策（纯函数）：首次用链上值；之后严格递增，但链上领先时以链上为准。
#[must_use]
pub fn pick_nonce(onchain: u64, cached: Option<u64>) -> u64 {
    match cached {
        None => onchain,
        Some(c) => onchain.max(c.saturating_add(1)),
    }
}

/// 私钥 → 地址（uncompressed pubkey 去前缀 → keccak256 → 后 20 字节）。
#[must_use]
pub fn address_from_secret(sk: &SecretKey) -> [u8; 20] {
    let pk = PublicKey::from_secret_key(&Secp256k1::new(), sk);
    address_of_pubkey(&pk.serialize_uncompressed())
}

/// 65 字节 uncompressed pubkey（首字节 0x04）→ EVM 地址。
#[must_use]
pub fn address_of_pubkey(pubkey: &[u8]) -> [u8; 20] {
    let body = if pubkey.len() == 65 && pubkey[0] == 0x04 {
        &pubkey[1..65]
    } else {
        pubkey
    };
    let h = keccak256(body);
    h[12..32].try_into().expect("20 bytes from 32")
}

#[cfg(test)]
mod tests {
    use super::*;
    use secp256k1::ecdsa::{RecoveryId, RecoverableSignature};

    /// EIP-155 示例钥匙（公开文档值，绝非本项目运营方钥匙）。
    const EXAMPLE_KEY: &str = "4646464646464646464646464646464646464646464646464646464646464646";

    fn addr(s: &str) -> [u8; 20] {
        hex::decode(s.trim_start_matches("0x"))
            .unwrap()
            .try_into()
            .unwrap()
    }

    fn bytes_of(s: &str) -> Vec<u8> {
        hex::decode(s.trim_start_matches("0x")).expect("vector hex")
    }

    /// 测试专用：把已编码元素包成列表。生产路径只有 [`rlp_list_payload`]
    /// （字段拼接而成），这里保留数组写法只为把 RLP 规范示例照抄得可读。
    fn rlp_list(items: &[Vec<u8>]) -> Vec<u8> {
        rlp_list_payload(&items.concat())
    }

    // ---- 参考向量：全部由 Foundry `cast mktx --legacy --private-key <EXAMPLE_KEY>` 现生成 ----

    /// 链 1、纯转账（EIP-155 文档那笔的形状）。
    const VECTOR_A: &str = "f86c808504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008026a0f3d5a3890fbcbd1f1f7c9affab932af4062e4f03e3ac8cea31ed36f705390da6a03cef06a6742d436a0c36ac89ca98197d44e122925ce59947d398172d97ce41cb";

    /// 链 10143、`depositNative(address)`、nonce 7（买入腿的 calldata 形状）。
    const VECTOR_B: &str = "f88b078517bfac7c008317839c945fbdb2315678afecb367f032d93f642f64180aa380a433bb7f910000000000000000000000003729f2b22d79a023f282afd9779d4c7821415c5a824f62a02c67dadc430efde2d5eb78b9c805c1193c60edbe758b9bfe8ef6cea6226fd308a033deeca75c12827dbec7b4e6efaf403809aaa2d06372b73e57bef8048c2f1b58";

    /// 链 10143、`payoutNative(address,uint256)`、68B calldata（出金腿的真实形状）。
    const VECTOR_C: &str = "f8ac80852e90edd000830150ce945fbdb2315678afecb367f032d93f642f64180aa380b844a6a11ee70000000000000000000000003729f2b22d79a023f282afd9779d4c7821415c5a0000000000000000000000000000000000000000000000001bc16d674ec80000824f61a0d594495967bc78702be96871c2d355180e154289b0a5933e08b905509ef7e1bba04a5c14f1de7ac3f1345f6c7f35df54de2800f05b07d1010574b410d22e6d608e";

    fn signer() -> EvmSigner {
        EvmSigner::from_key_hex(EXAMPLE_KEY).expect("example key")
    }

    #[test]
    fn derived_address_matches_independent_tool() {
        // cast wallet address --private-key 0x4646…46
        assert_eq!(
            hex::encode(signer().address()),
            "9d8a62f656a8d1615c1294fd71e9cfb3e4855a4f"
        );
    }

    #[test]
    fn signs_value_transfer_byte_identical_to_cast() {
        let tx = LegacyTx {
            nonce: 0,
            gas_price: 20_000_000_000,
            gas_limit: 21_000,
            to: addr("0x3535353535353535353535353535353535353535"),
            value: 1_000_000_000_000_000_000,
            data: Vec::new(),
            chain_id: 1,
        };
        assert_eq!(hex::encode(signer().sign(&tx).unwrap().raw), VECTOR_A);
    }

    #[test]
    fn signs_contract_call_36b_calldata_byte_identical_to_cast() {
        let data = bytes_of("0x33bb7f910000000000000000000000003729f2b22d79a023f282afd9779d4c7821415c5a");
        let tx = LegacyTx {
            nonce: 7,
            gas_price: 102_000_000_000,
            gas_limit: 1_541_020,
            to: addr("0x5FbDB2315678afecb367f032d93F642f64180aa3"),
            value: 0,
            data,
            chain_id: 10_143,
        };
        let signed = signer().sign(&tx).unwrap();
        assert_eq!(hex::encode(&signed.raw), VECTOR_B);
        // 交易哈希 = keccak(raw)，节点返回的哈希必须与本地自算一致
        // （cast decode-transaction 对同一笔给出 hash 字段）
        assert_eq!(
            hex::encode(signed.hash),
            "d08df96fe6f8fcd43dc4ff900c8cbf7ecede4011c1436930b750face7b86f736"
        );
    }

    #[test]
    fn signs_payout_native_byte_identical_to_cast() {
        // 出金腿真实形态：payoutNative(address,uint256)，68B calldata → RLP 长形式头
        let data = bytes_of(
            "0xa6a11ee70000000000000000000000003729f2b22d79a023f282afd9779d4c7821415c5a0000000000000000000000000000000000000000000000001bc16d674ec80000",
        );
        let tx = LegacyTx {
            nonce: 0,
            gas_price: 200_000_000_000,
            gas_limit: 86_222,
            to: addr("0x5FbDB2315678afecb367f032d93F642f64180aa3"),
            value: 0,
            data,
            chain_id: 10_143,
        };
        let raw = signer().sign(&tx).unwrap().raw;
        assert_eq!(hex::encode(&raw), VECTOR_C);
        // 68 字节 data 走长形式头（0xb8 0x44），断言它真出现在编码里
        assert!(raw.windows(2).any(|w| w == [0xb8, 0x44]));
    }

    #[test]
    fn signature_is_low_s_and_recovers_the_signing_key() {
        for hex_vector in [VECTOR_A, VECTOR_B, VECTOR_C] {
            let raw = bytes_of(&hex_vector);
            // low-s：s ≤ n/2 ⇒ 首字节 < 0x80（高半区的 s 首字节必 ≥ 0x80）
            let s_first = raw[raw.len() - 32];
            assert!(s_first < 0x80, "high-s in {hex_vector}");
        }
        // 自洽性：按我们的 (recid, r, s) 反推公钥，必须就是签名钥匙的地址——
        // 这条同时钉住「parity 翻转与 low-s 的耦合」（翻转 s 却忘了翻 parity ⇒ 恢复到别人地址）
        let tx = LegacyTx {
            nonce: 0,
            gas_price: 1,
            gas_limit: 1,
            to: addr("0x0000000000000000000000000000000000000001"),
            value: 0,
            data: Vec::new(),
            chain_id: 10_143,
        };
        let hash = tx.signing_hash();
        let secp = Secp256k1::new();
        let sig = secp.sign_ecdsa_recoverable(&Message::from_digest(hash), &signer().secret);
        let (recid, compact) = sig.serialize_compact();
        let (id, normalized) = normalize_low_s(recid, compact).unwrap();
        let rec = RecoveryId::from_i32(id).unwrap();
        let rs = RecoverableSignature::from_compact(&normalized, rec).unwrap();
        let pk = secp.recover_ecdsa(&Message::from_digest(hash), &rs).unwrap();
        assert_eq!(
            address_of_pubkey(&pk.serialize_uncompressed()),
            signer().address()
        );
    }

    /// `n - x (mod n)`（测试专用，用来手工造一个高-s 签名喂给规范化分支）。
    fn neg_mod_order(x: &[u8; 32]) -> [u8; 32] {
        // secp256k1 阶 n
        let n = bytes_of("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
        let mut borrow: i16 = 0;
        let mut out = [0u8; 32];
        for i in (0..32).rev() {
            let d = i16::from(n[i]) - i16::from(x[i]) - borrow;
            if d < 0 {
                out[i] = (d + 256) as u8;
                borrow = 1;
            } else {
                out[i] = d as u8;
                borrow = 0;
            }
        }
        out
    }

    /// 高-s 输入必须被翻成 low-s，且 parity 同步翻转（EIP-2）。
    #[test]
    fn normalize_low_s_flips_parity_only_when_needed() {
        // 先验证 neg_mod_order 本身：n - 1 = …4140（已知常数，别拿它去测没验证过的东西）
        let mut one = [0u8; 32];
        one[31] = 1;
        assert_eq!(
            hex::encode(neg_mod_order(&one)),
            "fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140"
        );

        let secp = Secp256k1::new();
        let sk = SecretKey::from_slice(&[0x11u8; 32]).unwrap();
        let msg = Message::from_digest([0xab; 32]);
        let sig = secp.sign_ecdsa_recoverable(&msg, &sk);
        let (recid, compact) = sig.serialize_compact();
        let id0 = recid.to_i32();

        // 正常签名本就 low-s：规范化原样保留、parity 不变
        let (id, again) = normalize_low_s(recid, compact).unwrap();
        assert_eq!(again, compact);
        assert_eq!(id, id0);

        // 造高-s（s → n - s）：规范化必须翻回原字节并把 parity 取反
        let mut hi = compact;
        hi[32..].copy_from_slice(&neg_mod_order(compact[32..].try_into().unwrap()));
        let (id, flipped_back) = normalize_low_s(recid, hi).unwrap();
        assert_eq!(flipped_back, compact, "s 翻回来了却没有还原字节");
        assert_eq!(id, id0 ^ 1, "s 翻转时 parity 必须同步取反");
        // 交叉验证：高-s 形态反推得到的公钥与 low-s 不同（证明这条分支真在管钱）
        let rec_low = RecoveryId::from_i32(id0).unwrap();
        let rec_high = RecoveryId::from_i32(id0 ^ 1).unwrap();
        let pk_low = secp
            .recover_ecdsa(
                &msg,
                &RecoverableSignature::from_compact(&compact, rec_low).unwrap(),
            )
            .unwrap();
        let pk_high = secp
            .recover_ecdsa(
                &msg,
                &RecoverableSignature::from_compact(&hi, rec_high).unwrap(),
            )
            .unwrap();
        assert_eq!(pk_low, pk_high);
        assert_ne!(pk_low, pk_high_recover(&secp, &msg, &hi, rec_low));
    }

    /// 用错 parity 恢复出的公钥（高-s + 未翻转 parity 的组合）——只为断言"不翻转就错"。
    fn pk_high_recover(
        secp: &Secp256k1<secp256k1::All>,
        msg: &Message,
        hi: &[u8; 64],
        rec: RecoveryId,
    ) -> PublicKey {
        secp.recover_ecdsa(msg, &RecoverableSignature::from_compact(hi, rec).unwrap())
            .unwrap()
    }

    // ---- RLP 单元 ----

    #[test]
    fn rlp_matches_x4_spec_examples() {
        assert_eq!(rlp_bytes(b""), vec![0x80]);
        assert_eq!(rlp_bytes(b"dog"), vec![0x83, b'd', b'o', b'g']);
        assert_eq!(rlp_bytes(&[0x0f]), vec![0x0f]); // 单字节 <0x80 即其自身
        assert_eq!(rlp_bytes(&[0x00]), vec![0x00]);
        assert_eq!(rlp_bytes(&[0x80]), vec![0x81, 0x80]); // 边界：0x80 需加长度前缀
        assert_eq!(rlp_bytes(&vec![0xa7; 55])[0], 0xb7); // 55B 短形式上界
        let long = rlp_bytes(&vec![0xb8; 56]);
        assert_eq!(&long[..2], &[0xb8, 56]); // 56B 起长形式
        // ["cat","dog"] → 0xc8 0x83 cat 0x83 dog
        assert_eq!(
            rlp_list(&[rlp_bytes(b"cat"), rlp_bytes(b"dog")]),
            vec![0xc8, 0x83, b'c', b'a', b't', 0x83, b'd', b'o', b'g']
        );
        assert_eq!(rlp_list(&[]), vec![0xc0]);
        // 列表 payload > 55B（真实交易体就落在这条分支：VECTOR_A payload 44B → 0xec）
        assert_eq!(rlp_list_payload(&vec![0x01; 56])[0], 0xf8);
    }

    #[test]
    fn integers_are_minimal_and_zero_is_empty() {
        assert_eq!(rlp_int(0u64), vec![0x80]);
        assert_eq!(rlp_int(15u64), vec![0x0f]);
        assert_eq!(rlp_int(1000u64), vec![0x82, 0x03, 0xe8]);
        assert_eq!(rlp_int(1u128 << 120), vec![0x90, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(rlp_int(u128::MAX).len(), 1 + 16);
    }

    #[test]
    fn r_and_s_are_canonical_integers_not_padded_strings() {
        // 前导零必须剥掉（33 字节那种"定长串"写法会被按整数解码的节点拒绝）
        let mut padded = [0u8; 32];
        padded[31] = 0x01;
        assert_eq!(rlp_scalar(&padded), vec![0x01]);
        assert_eq!(rlp_scalar(&[0u8; 32]), vec![0x80]);
        let mut full = [0u8; 32];
        full[0] = 0x7f;
        assert_eq!(rlp_scalar(&full)[0], 0xa0); // 无前置零 → 保持 32B
        assert_eq!(rlp_scalar(&full).len(), 33);
    }

    #[test]
    fn signing_payload_has_eip155_tail_and_broadcast_body_has_nine_items() {
        let tx = LegacyTx {
            nonce: 0,
            gas_price: 20_000_000_000,
            gas_limit: 21_000,
            to: addr("0x3535353535353535353535353535353535353535"),
            value: 1_000_000_000_000_000_000,
            data: Vec::new(),
            chain_id: 1,
        };
        let payload = tx.signing_payload();
        assert_eq!(&payload[payload.len() - 3..], &[0x01, 0x80, 0x80]); // chainId,0,0
        assert_eq!(payload[0], 0xec); // 0xc0 + 44
        // 广播体尾部是 v,r,s 三项而非 12 项：以 VECTOR_A 的已知字节锚定
        let raw = tx.raw_encode(0x26, &[0xf3; 32], &[0x3c; 32]);
        assert_eq!(&raw[..2], &[0xf8, 0x6c]);
        assert_eq!(raw.len(), 0x6e);
    }

    // ---- 钥匙装载与资金安全门 ----

    #[test]
    fn key_hex_accepts_0x_and_whitespace_and_rejects_bad_shapes() {
        assert!(EvmSigner::from_key_hex(&format!("0x{EXAMPLE_KEY}\n")).is_ok());
        assert!(EvmSigner::from_key_hex(EXAMPLE_KEY).is_ok());
        assert!(EvmSigner::from_key_hex("0x1234").is_err());
        assert!(EvmSigner::from_key_hex(&"z".repeat(64)).is_err());
        // 全零不是合法私钥（曲线阶约束）
        assert!(EvmSigner::from_key_hex(&"0".repeat(64)).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn key_file_gate_refuses_group_readable_and_accepts_0600() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("proof-play-key-gate-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("operator.key");
        std::fs::write(&path, format!("0x{EXAMPLE_KEY}\n")).unwrap();

        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let err = EvmSigner::from_key_file(&path).unwrap_err();
        assert!(err.contains("group/world-readable"), "unexpected: {err}");
        // 报错里不能出现私钥本身
        assert!(!err.contains(EXAMPLE_KEY), "error leaked the key");

        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(EvmSigner::from_key_file(&path).unwrap().address(), signer().address());

        // 0600 但内容坏了 = 显式报错（不能当成"没配钥匙"悄悄降级）
        std::fs::write(&path, "not-a-key\n").unwrap();
        assert!(EvmSigner::from_key_file(&path).unwrap_err().contains("operator key hex"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn refuses_to_sign_for_a_different_operator() {
        let s = signer();
        let other = addr("0x3729F2b22d79A023f282Afd9779D4C7821415C5A");
        let err = s.assert_signer_is(&other).unwrap_err();
        assert!(err.contains("refusing to sign payouts with the wrong key"), "{err}");
        assert!(!err.contains(EXAMPLE_KEY), "error leaked the key");
        assert!(s.assert_signer_is(&s.address()).is_ok());
    }

    #[test]
    fn debug_does_not_print_secret_material() {
        let text = format!("{:?}", signer());
        assert!(text.contains("9d8a62"), "{text}");
        assert!(!text.contains(EXAMPLE_KEY), "Debug leaked the key: {text}");
    }

    #[test]
    fn refuses_to_sign_with_unresolved_chain_id() {
        let tx = LegacyTx {
            nonce: 0,
            gas_price: 1,
            gas_limit: 1,
            to: addr("0x0000000000000000000000000000000000000001"),
            value: 0,
            data: Vec::new(),
            chain_id: 0,
        };
        assert!(signer().sign(&tx).unwrap_err().contains("chain id unresolved"));
    }

    // ---- nonce 决策 ----

    #[test]
    fn nonce_advances_locally_and_defers_to_chain_when_ahead() {
        assert_eq!(pick_nonce(9, None), 9); // 首次/重启：以链上为准
        assert_eq!(pick_nonce(9, Some(9)), 10); // 同一进程第二笔必须递增
        assert_eq!(pick_nonce(9, Some(10)), 11); // 链上还没打包 → 继续排
        assert_eq!(pick_nonce(42, Some(10)), 42); // 链上领先（别处花了 nonce）→ 跟链上
        assert_eq!(pick_nonce(u64::MAX, Some(u64::MAX)), u64::MAX); // 饱和不溢出

        let s = signer();
        assert_eq!(s.next_nonce(5), 5);
        assert_eq!(s.next_nonce(5), 6);
        s.forget_nonce();
        assert_eq!(s.next_nonce(5), 5); // 被拒后清账本，重新以链上值起算
    }
}
