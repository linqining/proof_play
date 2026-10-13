// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Groth16VerifierRoot} from "../src/Groth16VerifierRoot.sol";
import {SettleRoot, RootProof} from "../src/SettleRoot.sol";
import {RootWrapGolden} from "./RootWrapGolden.sol";
import {GasProbe} from "../src/GasProbe.sol";

/// @notice 目标架构（1 批 → 1 STARK 批终证 → 1 个常数尺寸 Groth16）的链上侧实测。
///
/// 证明与公开输入来自 `gen-sol-root --batch-dir <prove-batch 产物> --emit-sol`
/// ——**真批（K=8，2026-10-13）的真出证**，不是 mock。金向量常量见
/// `test/RootWrapGolden.sol`（固定种子 ⇒ 重跑字节级一致）。
///
/// # 本文件能证明什么、不能证明什么
/// - ✅ 5 个公开输入的真实证明在本 EVM 上配平通过（`verifyProof` 返回 true）。
/// - ✅ `settleRoot` 的四道 fail-closed 门各自独立可触发（aph/累加链/根拆分/重放）。
/// - ✅ `settleRoot` 的**本地 EVM gas**（EIP-197 定价）。
/// - ❌ **不是 Monad 测试网实测 gas**：Monad 的 `0x08` 配对实测 924k，是 EIP-197
///      公式（4 对 ≈181k）的 5.1×（`docs/BATCH_GAS_MODEL.md` §1）。本文件的数
///      只能当**下界**，投影口径见 `docs/PROVING_CAPACITY.md` §6b。
/// - ❌ 不验证 STARK（`SettleRoot` 头注的信任边界逐条成立）。
contract SettleRootTest is Test {
    Groth16VerifierRoot verifier;
    SettleRoot settle;

    bytes32 internal keccakRoot;

    function setUp() public {
        verifier = new Groth16VerifierRoot();
        settle = new SettleRoot(address(verifier), RootWrapGolden.PUB_0);
        // 根 = hi ‖ lo（与链上重组式同定义；split_root_hi_lo 的逆变换）
        keccakRoot = bytes32((RootWrapGolden.PUB_2 << 128) | RootWrapGolden.PUB_3);
    }

    function _proof() internal pure returns (RootProof memory p) {
        p.a = [RootWrapGolden.A0, RootWrapGolden.A1];
        p.b[0] = [RootWrapGolden.B00, RootWrapGolden.B01];
        p.b[1] = [RootWrapGolden.B10, RootWrapGolden.B11];
        p.c = [RootWrapGolden.C0, RootWrapGolden.C1];
    }

    function _publics() internal pure returns (uint256[5] memory pu) {
        pu[0] = RootWrapGolden.PUB_0;
        pu[1] = RootWrapGolden.PUB_1;
        pu[2] = RootWrapGolden.PUB_2;
        pu[3] = RootWrapGolden.PUB_3;
        pu[4] = RootWrapGolden.PUB_4;
    }

    /// 正例：真证明 + 真公开输入 ⇒ 配平通过。
    function test_verifyProof_realBatch() public view {
        uint256[] memory ps = _publicsArray();
        assertTrue(verifier.verifyProof(_proof().a, _proof().b, _proof().c, ps), "real batch proof must balance");
    }

    /// 形状门：公开输入个数不是 5 直接拒（常数形状的结构证据）。
    function test_verifyProof_rejectsWrongPublicsLength() public {
        uint256[] memory ps = new uint256[](4);
        vm.expectRevert(Groth16VerifierRoot.BadPublicInputsLength.selector);
        verifier.verifyProof(_proof().a, _proof().b, _proof().c, ps);

        uint256[] memory ps9 = new uint256[](9);
        vm.expectRevert(Groth16VerifierRoot.BadPublicInputsLength.selector);
        verifier.verifyProof(_proof().a, _proof().b, _proof().c, ps9);
    }

    /// 正例：结算一批，并把三处状态读回。
    function test_settleRoot_ok_and_state() public {
        uint256 startGas = gasleft();
        settle.settleRoot(keccakRoot, _proof(), _publics());
        emit log_named_uint("settleRoot call gas (local EVM, EIP-197 price)", startGas - gasleft());

        assertEq(settle.accHead(), RootWrapGolden.PUB_4, "acc chain head must advance to this batch_fact");
        assertTrue(settle.settledRoots(keccakRoot), "root must be marked settled");
        assertEq(settle.batchCount(), 1);
        assertEq(settle.rootAt(1), keccakRoot);
    }

    /// 重放：同一个根第二次必被拒（先撞累加链门，再验根门本身也独立生效）。
    function test_settleRoot_rejectsReplay() public {
        settle.settleRoot(keccakRoot, _proof(), _publics());
        // 第二次：acc_prev 已经不匹配（链头推进了）⇒ 先被 AccChainBroken 拒。
        vm.expectRevert(SettleRoot.AccChainBroken.selector);
        settle.settleRoot(keccakRoot, _proof(), _publics());

        // 把链头强改回这批的 acc_prev（只为了单独逼出根门，不是正常路径）。
        // slot 0 = accHead 的存储位置，由下面这次 load 实测确认，不靠猜。
        assertEq(vm.load(address(settle), 0), bytes32(RootWrapGolden.PUB_4), "slot0 must be accHead");
        vm.store(address(settle), bytes32(0), bytes32(RootWrapGolden.PUB_1));
        vm.expectRevert(SettleRoot.AlreadySettled.selector);
        settle.settleRoot(keccakRoot, _proof(), _publics());
    }

    /// 累加链连续性：acc_prev 不等于链头就拒（首批必须 0）。
    function test_settleRoot_rejectsAccChainBreak() public {
        uint256[5] memory pu = _publics();
        pu[1] = 1; // 伪造成"接在别的批后面"
        vm.expectRevert(SettleRoot.AccChainBroken.selector);
        settle.settleRoot(keccakRoot, _proof(), pu);
    }

    /// 钉扎程序哈希：换 aph 即换电路语义，拒。
    function test_settleRoot_rejectsWrongAggregatorHash() public {
        uint256[5] memory pu = _publics();
        pu[0] = RootWrapGolden.PUB_0 + 1;
        vm.expectRevert(SettleRoot.BadAggregatorHash.selector);
        settle.settleRoot(keccakRoot, _proof(), pu);
    }

    /// 根拆分：hi/lo 必须重组出提交的那个 keccak 根。
    function test_settleRoot_rejectsRootMismatch() public {
        vm.expectRevert(SettleRoot.RootMismatch.selector);
        settle.settleRoot(keccakRoot ^ bytes32(uint256(1)), _proof(), _publics());
    }

    /// hi/lo 越界（≥2^128）不是 split 的像 ⇒ 拒（防 (hi<<128) 截断伪装）。
    function test_settleRoot_rejectsRootSplitOutOfRange() public {
        uint256[5] memory pu = _publics();
        pu[2] = pu[2] + (1 << 128);
        vm.expectRevert(SettleRoot.RootSplitOutOfRange.selector);
        settle.settleRoot(keccakRoot, _proof(), pu);
    }

    /// 篡改公开输入 ⇒ BadProof（语句与证明的绑定不是摆设）。
    function test_settleRoot_rejectsTamperedPublics() public {
        uint256[5] memory pu = _publics();
        pu[4] = pu[4] + 1; // fact 漂移，但 hi/lo 仍是合法根拆分
        vm.expectRevert(SettleRoot.BadProof.selector);
        settle.settleRoot(keccakRoot, _proof(), pu);
    }

    /// 篡改证明点 A ⇒ 配平预编译直接拒绝该点（EIP-197 会做曲线归属校验），
    /// 所以拿到的是 PairingPrecompileFailed 而不是 BadProof —— 两者都是 fail-closed，
    /// 但错误类型必须实测确认，不能按名字猜。
    function test_settleRoot_rejectsTamperedProofPoint() public {
        RootProof memory p = _proof();
        p.a[0] = p.a[0] + 1;
        vm.expectRevert(Groth16VerifierRoot.PairingPrecompileFailed.selector);
        settle.settleRoot(keccakRoot, p, _publics());
    }

    /// 单独量一下 verifier 的配平成本（EIP-197 价），供 Monad 投影用。
    function test_gas_pairingOnly() public {
        uint256[] memory ps = _publicsArray();
        uint256 startGas = gasleft();
        assertTrue(verifier.verifyProof(_proof().a, _proof().b, _proof().c, ps));
        emit log_named_uint("verifyProof gas (5 publics, local EVM)", startGas - gasleft());
    }

    function _publicsArray() internal pure returns (uint256[] memory ps) {
        uint256[5] memory pu = _publics();
        ps = new uint256[](5);
        for (uint256 i = 0; i < 5; ++i) {
            ps[i] = pu[i];
        }
    }

    /// 本地分量实测：配对预编译 + 5 个公开输入的 vk_x 链。
    /// 这是把上面的本地 gas 投影到 Monad 价格所需的两个可测分量
    /// （Monad 侧配对/乘加单价已由 `GasProbe` 在测试网实测，见 BATCH_GAS_MODEL §1）。
    function test_probe_local_precompile_components() public {
        GasProbe probe = new GasProbe();
        uint256 g = gasleft();
        probe.pairingOnce();
        emit log_named_uint("local pairingOnce gas", g - gasleft());
        g = gasleft();
        probe.vkChain(5);
        emit log_named_uint("local vkChain(5) gas", g - gasleft());
        g = gasleft();
        probe.vkChain(1);
        emit log_named_uint("local vkChain(1) gas", g - gasleft());
        // 纯存储/事件分量（settleRoot 外层里非预编译的那部分的下界近似）
        g = gasleft();
        settle.settleRoot(keccakRoot, _proof(), _publics());
        emit log_named_uint("local settleRoot call gas (again)", g - gasleft());
    }
}
