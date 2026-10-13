// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

/// @notice groth16-wrap 金向量（gen-sol 生成；与 Groth16Verifier.sol 的 VK
///         同一次固定种子 setup 产出）。
/// @dev calldata 字序：G2 为 EVM 字序 [i系数, 实系数]（= wrap-proof 产物
///         JSON 的 proof.b_evm）。solc 0.8 不支持数组型 constant ——
///         全部展开为标量；组装见 WrapSettle.t.sol。
library Golden {
    /// 证明 A（G1 x, y）。
    uint256 constant A0 = 0x2535917cca5efc65a960b3fc5541f6cac864eb951f89d6afb6642a8300c3b663;
    uint256 constant A1 = 0x01006a014baa3ef958b187721ed3936577981994a5006f0bb4fcc2fe1bdff4ec;
    /// 证明 B（G2，EVM/calldata 字序 [Xi, Xr, Yi, Yr]）。
    uint256 constant B0 = 0x0ee26bec91f006b2d0beedbb29b05b9a06ddfc7bb8206ad72d137fd360e60e9d;
    uint256 constant B1 = 0x273bf78786710ac12653e233ad2be4c90ad14a6db95f8085cf367215ae99bc65;
    uint256 constant B2 = 0x1203a0fa3a270b5ac28d1c7b0216a82d09d8d2abd1b651b4d78dbf5814f965f1;
    uint256 constant B3 = 0x20db004e08ef1a318486a0de1f047f5a6c09abfaa5554dd9cb632bde71aaf043;
    /// 证明 C（G1 x, y）。
    uint256 constant C0 = 0x11c131f9573dd11558ffba7830efacaf97f7de3129ea485829b03c4667883939;
    uint256 constant C1 = 0x2ae5199b24d84df9c3bcd0f8325741e290c2aab71cdfdb81dddbcd822e4d95a8;
    /// 公开语句 [programHash, handBinding, fact]。
    uint256 constant PUB0 = 0x03977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d;
    uint256 constant PUB1 = 0x0755d066e8c762fd3d4f6f45916c9bf1ce108acbfbc92c1d7cb575f83fad52a2;
    uint256 constant PUB2 = 0x0341290832453562fd7fc8366174dab03fa2489eb8ed6b930c3eca7bdc6b1d73;
}
