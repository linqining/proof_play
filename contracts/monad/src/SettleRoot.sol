// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

import {Groth16VerifierRoot} from "./Groth16VerifierRoot.sol";

/// @notice 终证批的 Groth16 证明体（静态 tuple，与 gen-sol-root 的 452B calldata 同形）。
struct RootProof {
    uint256[2] a;
    uint256[2][2] b;
    uint256[2] c;
}

/// @title SettleRoot —— 目标架构的结算入口：一批 → 一个 STARK 批终证 → 一个常数尺寸 Groth16
///
/// 与 `SettleBatch` 的区别就是这条路径的全部卖点：**每批只有一个证明、公开输入恒为 5 个**
/// （`[aggregator_program_hash, acc_prev, root_hi, root_lo, batch_fact]`），
/// 链上 gas 与批内手数 K **无关**（`docs/PROVING_CAPACITY.md` §6/§7b）。
///
/// 校验链（fail-closed，四条各自独立可测）：
/// 1. `publics[0] == aggregatorProgramHash`（构造时钉死，换程序必换实例）；
/// 2. `publics[1] == accHead`：**累加链连续性**——本批必须接在上一个已结算批的
///    `batch_fact` 上（首批 `accHead = 0`）。这条是 `SettleBatch` 没有的新保证：
///    批次之间从此不可重排、不可跳号；
/// 3. `bytes32((publics[2] << 128) | publics[3]) == keccakRoot` 且 hi/lo 各 < 2^128：
///    链上锚定「这个 keccak 批根」本身；
/// 4. `Groth16VerifierRoot.verifyProof` —— 电路内把 `batch_fact` 钉成
///    `poseidon([aph ‖ 8 词根输出 ‖ acc_prev ‖ hi ‖ lo])` 的 Poseidon 像。
///
/// # 信任边界（必须与 `SettleBatch` 的区别一起读，别当去信任事实引用）
///
/// 1. **不验证 STARK**：本电路不验折叠树/叶证明，链上命题只是「存在一个 8 词根输出，
///    使 batch_fact 是它的 Poseidon 像 + 该 keccak 根 + 该 acc_prev」，
///    「根输出确实折叠自这 K 手语句」由链下 fact-verify（钉 verifier 程序哈希）
///    与 `L1Inbox` 批根锚把关 + operator 背书。要变成电路内绑定 = #79 in-circuit FRI
///    + `StarkVerifier` 交付（`docs/PROVING_CAPACITY.md` §5d）。
/// 2. **链上没有逐手台账了**：`SettleBatch` 逐手写 `settledFact[hand_binding]`
///    （同一手全局一次性）；本合约的公开输入里没有 binding ⇒ **同一手被放进两个不同批次
///    这件事链上拒不了**，只能靠累加链 + 链下语句集去重把关。这是常数尺寸的代价，
///    不是可以事后靠参数补掉的性质。
/// 3. **两个 `batch_fact` 不是同一个值**：批终证电路内算的是
///    `poseidon([acc_prev, root_hi, root_lo, k] ‖ 17K 段)`（`stark_final::expected_batch_fact`），
///    而这里是 `poseidon([aph ‖ 8 词根输出 ‖ acc_prev ‖ hi ‖ lo])`。本合约把 `accHead`
///    推进到**后者**，所以 `SettleRoot` 与 `SettleBatch` 的累加链**不可混用**
///    （同一批两条路各投一次会得到两个不同的链头）。上链前必须二选一定版。
/// 4. **Trusted setup**：VK 来自固定种子单方仪式（测试网口径），主网须换 MPC ceremony。
contract SettleRoot {
    Groth16VerifierRoot public immutable verifier;
    uint256 public immutable aggregatorProgramHash;

    /// 累加链头：上一个已结算批的 `batch_fact`（首批前 = 0）。
    uint256 public accHead;
    /// 已结算批数（只用于观测/对账，不参与校验）。
    uint256 public batchCount;
    /// keccak 批根 → 已结算。
    mapping(bytes32 => bool) public settledRoots;
    /// 批序号 → keccak 批根（把滚动链体出来，供链下/桥侧对账）。
    mapping(uint256 => bytes32) public rootAt;

    event RootSettled(
        address indexed operator,
        bytes32 indexed keccakRoot,
        uint256 indexed batchFact,
        uint256 accPrev,
        uint256 seq
    );

    error BadAggregatorHash();
    error AccChainBroken();
    error RootSplitOutOfRange();
    error RootMismatch();
    error AlreadySettled();
    error BadProof();

    constructor(address verifier_, uint256 aggregatorProgramHash_) {
        require(verifier_ != address(0), "verifier=0");
        verifier = Groth16VerifierRoot(verifier_);
        aggregatorProgramHash = aggregatorProgramHash_;
    }

    /// @notice 结算一批（一个证明、5 个公开输入，gas 与 K 无关）。
    /// @param keccakRoot 本批语句集的 keccak 根（与 SettleBatch 同定义）
    /// @param proof      覆盖本批终证语句的 Groth16 证明
    /// @param publics    [aph, acc_prev, root_hi, root_lo, batch_fact]
    function settleRoot(
        bytes32 keccakRoot,
        RootProof calldata proof,
        uint256[5] calldata publics
    ) external {
        if (publics[0] != aggregatorProgramHash) revert BadAggregatorHash();
        if (publics[1] != accHead) revert AccChainBroken();
        if (publics[2] >> 128 != 0 || publics[3] >> 128 != 0) revert RootSplitOutOfRange();
        if (bytes32((publics[2] << 128) | publics[3]) != keccakRoot) revert RootMismatch();
        if (settledRoots[keccakRoot]) revert AlreadySettled();

        // 定长 calldata 数组不能隐式转动态数组（solc 9553），逐项拷贝后再验。
        uint256[] memory ps = new uint256[](5);
        ps[0] = publics[0];
        ps[1] = publics[1];
        ps[2] = publics[2];
        ps[3] = publics[3];
        ps[4] = publics[4];
        if (!verifier.verifyProof(proof.a, proof.b, proof.c, ps)) revert BadProof();

        settledRoots[keccakRoot] = true;
        accHead = publics[4];
        unchecked {
            ++batchCount;
        }
        rootAt[batchCount] = keccakRoot;
        emit RootSettled(msg.sender, keccakRoot, publics[4], publics[1], batchCount);
    }
}
