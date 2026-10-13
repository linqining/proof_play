// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

/// @notice groth16-wrap 批量金向量（gen-sol-batch --sub-n 4
///         --sub-count 1 生成；4 条语句、1 个
///         证明共享同一 VK —— 与生产「64 手 = 4 × N16 连验」同构）。
/// @dev keccak 根 = SettleBatch 链上口径（leaf_i =
///         keccak256(uint32(i) ‖ program_hash ‖ hand_binding ‖ fact)，两两
///         折叠）；appchain 根 = poker-appchain pipeline.rs::batch_root 的
///         离线对拍口径（Monad 无 Poseidon 预编译，链上验不了）。
library BatchGolden {
    uint256 constant SUB_N = 4;
    uint256 constant SUB_COUNT = 1;
    uint256 constant TOTAL_STATEMENTS = 4;
    bytes32 constant KECCAK_ROOT = 0x32c5ea3dc57bc730468ce5ba0bfa5be88620d33e0727adb60cddc66fdb7e1f17;
    bytes32 constant APPCHAIN_ROOT = 0x00da31d4171c35b4a83458e45a072059d5f740a5e3315b0c35a958798957b0d4;
    uint256 constant PROGRAM_HASH = 0x03977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d;

    uint256 constant HB0 = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a2;
    uint256 constant FACT0 = 0x0341290832453562fd7fc8366174dab03fa2489eb8ed6b930c3eca7bdc6b1d73;
    uint256 constant HB1 = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a3;
    uint256 constant FACT1 = 0x00e104690b83137578837fba8db39b7d0ac3ce9b3da491fcde6ee22cea7f2ae1;
    uint256 constant HB2 = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a4;
    uint256 constant FACT2 = 0x05a5a1e6e2a7a55c063ded65d938faf4c101427b25b86dad6a5bf816926ecf77;
    uint256 constant HB3 = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a5;
    uint256 constant FACT3 = 0x0470606bfdb6db6a7b44b3b2612823fa94620072aabe39e6ebea7c97d275fd79;


    uint256 constant P0_A0 = 0x0ff8e8c4e0efab75fe209d7583711dc690d3f638dd866dcb07136d6b715100b2;
    uint256 constant P0_A1 = 0x079ad44b8456253433d39e82e07ac144081b0ee184c94221e0f7f41bd962908e;
    uint256 constant P0_B0 = 0x240a9e0ff2cc5679a396aac9e0b5be9220149decc35c2609e7d7e35b8afb41a3;
    uint256 constant P0_B1 = 0x1c302ed38a1d8d5f1e05d384c011d3934020a51febca08cfacf6c9d60deb6cc0;
    uint256 constant P0_B2 = 0x1cf2e87a51e698d7b7753fa38590153b28947b4983b08dae774b128410bcd7f3;
    uint256 constant P0_B3 = 0x07284a10326bf3d116787ee5cc2037f1082130e3793cd8a956d43692e0817d0d;
    uint256 constant P0_C0 = 0x1079e218023376dbc01810cb6e192a41ee1fb9de231abba71864a6e1dcdc3c4a;
    uint256 constant P0_C1 = 0x099185daafe48cc92d3e8151e696f1ca3488679a02b0388670455131caa714cb;


    /// 第 j 个证明的 calldata（a/b/c + 该证明的 2N+1 公开输入）。
    function proofCalldata(uint256 j)
        internal pure
        returns (
            uint256[2] memory a,
            uint256[2][2] memory b,
            uint256[2] memory c,
            uint256[] memory p
        )
    {
        if (j == 0) {
            a = [P0_A0, P0_A1];
            b[0] = [P0_B0, P0_B1];
            b[1] = [P0_B2, P0_B3];
            c = [P0_C0, P0_C1];
            p = new uint256[](2 * SUB_N + 1);
            p[0] = 0x03977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d;
            p[1] = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a2;
            p[2] = 0x0341290832453562fd7fc8366174dab03fa2489eb8ed6b930c3eca7bdc6b1d73;
            p[3] = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a3;
            p[4] = 0x00e104690b83137578837fba8db39b7d0ac3ce9b3da491fcde6ee22cea7f2ae1;
            p[5] = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a4;
            p[6] = 0x05a5a1e6e2a7a55c063ded65d938faf4c101427b25b86dad6a5bf816926ecf77;
            p[7] = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a5;
            p[8] = 0x0470606bfdb6db6a7b44b3b2612823fa94620072aabe39e6ebea7c97d275fd79;
            return (a, b, c, p);
        }

        revert("no such proof");
    }

    /// keccak 叶子数组（语句顺序 = 电路语句序）。
    function leafs() internal pure returns (bytes32[] memory out) {
        out = new bytes32[](TOTAL_STATEMENTS);
        out[0] = keccak256(abi.encodePacked(uint32(0), PROGRAM_HASH, HB0, FACT0));
        out[1] = keccak256(abi.encodePacked(uint32(1), PROGRAM_HASH, HB1, FACT1));
        out[2] = keccak256(abi.encodePacked(uint32(2), PROGRAM_HASH, HB2, FACT2));
        out[3] = keccak256(abi.encodePacked(uint32(3), PROGRAM_HASH, HB3, FACT3));

    }
}
