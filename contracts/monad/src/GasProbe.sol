// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

/// **计量专用合约，不进生产路径、不接服务端。**
///
/// 为什么要它：`settleBatch` 的成本线性项有三条（逐公开输入的 ecMul+ecAdd 链、
/// 批 keccak 树、逐手 settledFact 写槽），但真实 verifier 的 `NUM_PUBS=9`/`SUB_N=4`
/// 与电路形状和 VK 绑死，没法靠"截短 pubList"测出信号数的边际成本。这里用
/// **与 `Groth16VerifierBatch` 同一段 `_mulAdd`/配对代码**在任意 n 上跑，把斜率
/// 量出来，再用真笔 `gasUsed` 对账拟合模型。
/// 注意口径：`vkChain` 的 p/q 用曲线生成元 (1,2)、标量取 ~250 位真实量级
/// （ecMul 计价看标量有效位数）；真实 verifier 的 pubSignals 来自 calldata，
/// 本探针的中间点在 memory，所以这条是"上界近似"，对账时差额会显出来。
contract GasProbe {
    uint256 internal constant VK_ALPHA1_X = 0x229a9bba3e2ec298421ee522cbe43bf85c7a6520cff8040932df6fd00ec91299;
    uint256 internal constant VK_ALPHA1_Y = 0x089b02f449d88577eb97bb1de2cd706d6bce159d305eeedc2f120fd59d627e87;
    uint256 internal constant VK_BETA2_0 = 0x2db156a56688e73d697c5c955e0f4feae0244debd46583b3f4cc89239208cc04;
    uint256 internal constant VK_BETA2_1 = 0x054a5c7f2ef53a63c982f9e0a8789c4195006760dade42c87b22038cb22454a9;
    uint256 internal constant VK_BETA2_2 = 0x11dd77b7501816361b5dc528314f0864c9fcc5903f10ee11186bacba8076f5f4;
    uint256 internal constant VK_BETA2_3 = 0x26fe1e63176ef4a7cf8562cd980f05d1e992b9cbf28eb5d20d3dfe9ea202e329;
    uint256 internal constant VK_GAMMA2_0 = 0x13bfc874545c7adc450a1e087d17c9942f775be5dc2b7d5089f88d91def4e896;
    uint256 internal constant VK_GAMMA2_1 = 0x2a2df1e80152bbfd96b18e8f534016216a0b16234fdb85b9136f4137be794473;
    uint256 internal constant VK_GAMMA2_2 = 0x0801fa0f37bc3786fdd4c903d1c5ae2627dd39b558ee9c6951659562e372a2a4;
    uint256 internal constant VK_GAMMA2_3 = 0x2b55caf98584b2394b1d0aa560ebd002e6a17539c02aca49a5077995f9983ec5;
    uint256 internal constant VK_DELTA2_0 = 0x19d65d0aac55a4e7ae9d7351fb909bb9de7a691756df9688f83e86e18f80f63b;
    uint256 internal constant VK_DELTA2_1 = 0x215f18a3fcb939e8da53b1f187c4b38efa235317188d10c9a125838ecb2b1d82;
    uint256 internal constant VK_DELTA2_2 = 0x17cc0c58b35060ee50d78791138f0a395fb438af9d4b586c86db2e95b64bcc43;
    uint256 internal constant VK_DELTA2_3 = 0x2b323d1aed273d1989498e5bf97154fe33368339f86992b3fd4408f393210df1;

    mapping(uint256 => uint256) public settledFact;

    function _mulAdd(
        uint256[2] memory p,
        uint256 s,
        uint256[2] memory q
    ) internal view returns (uint256[2] memory) {
        (bool okM, bytes memory outM) = address(0x07).staticcall(abi.encodePacked(q[0], q[1], s));
        if (!okM || outM.length != 64) revert("ecMul");
        (uint256 mx, uint256 my) = abi.decode(outM, (uint256, uint256));
        (bool okA, bytes memory outA) = address(0x06).staticcall(abi.encodePacked(p[0], p[1], mx, my));
        if (!okA || outA.length != 64) revert("ecAdd");
        (uint256 ax, uint256 ay) = abi.decode(outA, (uint256, uint256));
        return [ax, ay];
    }

    /// n 个公开输入的 vk_x 链：n=2 是"root-based 方案"的形状，n=9/18 是现在 4/8 语句
    function vkChain(uint256 n) external view returns (uint256) {
        uint256[2] memory vkx = [uint256(1), uint256(2)];
        uint256[2] memory q = [uint256(1), uint256(2)];
        for (uint256 i = 0; i < n; ++i) {
            vkx = _mulAdd(vkx, 0x229a9bba3e2ec298421ee522cbe43bf85c7a6520cff8040932df6fd00ec91299 + i, q);
        }
        return vkx[0];
    }

    /// 一次完整 Groth16 配平（4 对点），与 `_pairingCheck` 同构（点值合法性照抄 VK）
    function pairingOnce() external view returns (bool) {
        bytes memory input = bytes.concat(
            abi.encodePacked(VK_ALPHA1_X, VK_ALPHA1_Y, VK_BETA2_0, VK_BETA2_1, VK_BETA2_2, VK_BETA2_3),
            abi.encodePacked(VK_ALPHA1_X, VK_ALPHA1_Y, VK_GAMMA2_0, VK_GAMMA2_1, VK_GAMMA2_2, VK_GAMMA2_3),
            abi.encodePacked(VK_ALPHA1_X, VK_ALPHA1_Y, VK_DELTA2_0, VK_DELTA2_1, VK_DELTA2_2, VK_DELTA2_3),
            abi.encodePacked(VK_ALPHA1_X, VK_ALPHA1_Y, VK_BETA2_0, VK_BETA2_1, VK_BETA2_2, VK_BETA2_3)
        );
        (bool ok, bytes memory out) = address(0x08).staticcall(input);
        require(ok && out.length == 32, "pairing");
        return abi.decode(out, (bool));
    }

    /// 批 keccak 树：count 条语句（叶子 count 次 + 折叠 count-1 次）
    function keccakTree(uint256 count) external pure returns (bytes32) {
        bytes32[] memory level = new bytes32[](count);
        for (uint256 i = 0; i < count; ++i) {
            level[i] = keccak256(abi.encodePacked(uint32(i), VK_ALPHA1_X, i + 7, i * 3));
        }
        while (level.length > 1) {
            uint256 m = level.length / 2;
            for (uint256 i = 0; i < m; ++i) {
                level[i] = keccak256(abi.encodePacked(level[2 * i], level[2 * i + 1]));
            }
            assembly { mstore(level, m) }
        }
        return level[0];
    }

    /// 逐手入账：n 次冷槽写入（与 SettleBatch.settledFact 同构）
    function writeFacts(uint256 n) external {
        for (uint256 i = 0; i < n; ++i) {
            settledFact[i] = uint256(block.timestamp) + i;
        }
    }
}
