// SPDX-License-Identifier: BUSL-1.1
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
    uint256 internal constant VK_IC0_X = 0x2b3f130692abc1ab4b3af97623e35d172b37f668207457bb4490f292f9e07308;
    uint256 internal constant VK_IC0_Y = 0x084a1c068f70755233e4908620cf92241ca3d8c6dfbe6a615df1c86a9a30f2b2;
    uint256 internal constant VK_IC1_X = 0x292b1f5db435e00ee06a295b969a45b5e9e57fafc953faaa99aec4519bcf8d15;
    uint256 internal constant VK_IC1_Y = 0x239cc13b7febaab2e4af4b8c14639452a3c4d010c0f1c1a93d7958b1deff77bb;
    uint256 internal constant VK_IC2_X = 0x1f0194451c402ecd3c4dfffc10f65d99b15dc69f774866907ac769b69faf65d5;
    uint256 internal constant VK_IC2_Y = 0x0129657bdf1cb733c717d1e64be83d37bb58bb706fcd76c01833c0a2360966e7;
    uint256 internal constant VK_IC3_X = 0x1dba02ad975bbd4837b6ea67f8416acded2819e2845e25bb15a042e081a3f8cd;
    uint256 internal constant VK_IC3_Y = 0x1c3e8ba7f673161aab567b18e95fb7475c3be405830377280c114684977628dc;
    uint256 internal constant VK_IC4_X = 0x1005ae70549c130e8c439694fd3d44fbfc2600a1da63668fae3d10bfef3ff491;
    uint256 internal constant VK_IC4_Y = 0x1cc13718bb9a38e3145a3b157cb3cf763aaa2cca82308af28133bc51013ef33e;
    uint256 internal constant VK_IC5_X = 0x2954232ad4ae85b23d3cda7fed74c0ef47fc3d53c369940c5fe572769422c99e;
    uint256 internal constant VK_IC5_Y = 0x019e229286fcb62bfb86fba266bff161ec9720d5e5add0d3ce8cc409c2217e51;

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
        ic[0] = [VK_IC0_X, VK_IC0_Y];
        ic[1] = [VK_IC1_X, VK_IC1_Y];
        ic[2] = [VK_IC2_X, VK_IC2_Y];
        ic[3] = [VK_IC3_X, VK_IC3_Y];
        ic[4] = [VK_IC4_X, VK_IC4_Y];
        ic[5] = [VK_IC5_X, VK_IC5_Y];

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
