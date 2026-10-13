// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

/// @notice gen-sol-root 产物（常数尺寸终证包裹，5 公开输入）。
/// @dev 由 `gen-sol-root --emit-sol` 生成，重跑字节级一致（固定种子）。
///      G2 字序 = EIP-197（虚部在前），与 Groth16VerifierRoot 的 calldata 约定同式。
library RootWrapGolden {
    uint256 constant A0 = 0x06b78d01a7e99f4516283f32b3e063fee96ed04e08776c124fe2b23b2803aa77;
    uint256 constant A1 = 0x12400302e5d6c22527116e820ecea6a304f20d746d167112f0cbe3acd59bf0ce;
    uint256 constant B00 = 0x2955f34013a1467e40acb47deec21792ac5871d405166f31b9f1248c56212a49; // x 虚部
    uint256 constant B01 = 0x17db829d39dc0084f4f19e1aaf9cfd946dc2d89330795307fa03a3dd0fcd0ecf; // x 实部
    uint256 constant B10 = 0x0c74cfdadf07dfa6ab3ae6f580d9c6648203168154e440a9b0121bc60dc28b3e; // y 虚部
    uint256 constant B11 = 0x09174ba766b756f6dff187bac95dbbd9b608e042a3dd1c3a6b3a4ed76f4ac4ff; // y 实部
    uint256 constant C0 = 0x172833d6073ca55ed4c9c4dbeebc8a9ad174f9d9ddc24493efe26931dd1145e8;
    uint256 constant C1 = 0x061c463b1e67fe887c805c67e9aa32b7e0aa7745985480d33ede01ebc683a827;
    uint256 constant PUB_0 = 0x03977925c8f46d896d04f4b76c18874e0f9a05a4c860f0de56236518e9faf74d;
    uint256 constant PUB_1 = 0x0000000000000000000000000000000000000000000000000000000000000000;
    uint256 constant PUB_2 = 0x000000000000000000000000000000000261a3d6ed5599e29f78806b0e6d4fbb;
    uint256 constant PUB_3 = 0x0000000000000000000000000000000000416dca790e905e8d9857622d594351;
    uint256 constant PUB_4 = 0x004324a63f79294b7ee37951ba72665d93d918d0d6eeef369971d6c092961bb0;
}
