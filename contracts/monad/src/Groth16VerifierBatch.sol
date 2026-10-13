// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.24;

/// @notice groth16-wrap 批量包裹电路（BN254，N=4 条语句/证明）的
///         Groth16 verifier。
/// @dev 由 poker_texas_air/groth16-wrap 的 `gen-sol-batch --sub-n 4`
///      生成，VK 来自固定种子单方仪式 —— **测试网口径**；主网部署必须换
///      MPC powers-of-tau ceremony。公开输入 2N+1 =
///      [program_hash, hand_binding_1, fact_1, …, hand_binding_N, fact_N]，
///      语义与单手电路逐字段相同（N 份并列、共享 program_hash 绑定）。
///      同形状电路共享本 VK：生产 64 手 = 4 × N16 证明连验，即同一 VK。
///      本合约 **不验证 STARK**。
contract Groth16VerifierBatch {
    // BN254 基域（EIP-197 alt_bn128 Fp）
    uint256 internal constant P =
        21888242871839275222246405745257275088696311157297823662689037894645226208583;

    uint256 internal constant SUB_N = 4;
    uint256 internal constant NUM_PUBS = 9;

    // ---- Verifying Key（gen-sol-batch 注入；G2 字序 = EIP-197 (虚部 c1, 实部 c0)；
    //      solc 0.8 不支持数组型 constant，全部展开为标量） ----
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
    uint256 internal constant VK_IC0_X = 0x04d48b9f4b7f91bbb1b0e6b8da219108175b8eab7158b04f520cc6dcec763f58;
    uint256 internal constant VK_IC0_Y = 0x0db8079ce68d9640401959d3694ad14da85f08af933bc7b6e1c2e4d9e41fbeaa;
    uint256 internal constant VK_IC1_X = 0x11bee9f1c35a73a810247f70823820f5045658909abcdeb03088e320282224fe;
    uint256 internal constant VK_IC1_Y = 0x0a6109e24ba4beae0742de8caa60cb3865d3c58f080997d19680a1aebc669919;
    uint256 internal constant VK_IC2_X = 0x18154b49a624168a6d5800146fe8ccd8c7fa403f8294f1d1ab420aa76251fd45;
    uint256 internal constant VK_IC2_Y = 0x1bfe4dfa28f6d374d99b63721ce7a4cf0758dc33035ad35dcdc36092d4c9d067;
    uint256 internal constant VK_IC3_X = 0x2ef6cb1d20a993e697b663bccdf858ddddad0a4453360060242f7d52b617adcb;
    uint256 internal constant VK_IC3_Y = 0x0e37db6936809638b1e2f0b7ded0b5fa29be19efd41bb7ac88712227961a4aed;
    uint256 internal constant VK_IC4_X = 0x0dc20582efb8ba140740f486686e27b6d64627ac8ddfd2c4f70a59f2209b575c;
    uint256 internal constant VK_IC4_Y = 0x2b530a68c6746cc80910ec948be986df21f19ffa79a13dba049824e1b4640225;
    uint256 internal constant VK_IC5_X = 0x2b5921b92ddc372fe8dcb5637de368de8737d8193fb5cf4a3894a6fcc809e474;
    uint256 internal constant VK_IC5_Y = 0x10dd0a2edad73f0271f696becd4a65fccf5d06dba1b0784ed2624e98d92ebd3e;
    uint256 internal constant VK_IC6_X = 0x02f5b6bd5ffe0112f68d5b6cc1d500411898a39170ed4da5b07dbc6c8677ba88;
    uint256 internal constant VK_IC6_Y = 0x01670fdd0d98502b516fab83e677833ad9a0a430115b81cf0fc8fb798c47d2ca;
    uint256 internal constant VK_IC7_X = 0x1a97d987f628b69cdb1f4cb11b3660f7612f06627a026e6bf4a0c5536a531ff8;
    uint256 internal constant VK_IC7_Y = 0x18b728f05cdf4aa0ed21e4d74f046704c01427e4fa050fa9114e8386c06db3c5;
    uint256 internal constant VK_IC8_X = 0x1753ba0012985e19744b3b91c7662e208ba8659e9eb10ebd575417e4993a6b4b;
    uint256 internal constant VK_IC8_Y = 0x0f3e9ae37870eb695ada2634d628600cc0a2ee204b315867066c37c284f1bf5a;
    uint256 internal constant VK_IC9_X = 0x13ed160ae78ef01224cc689e30beb3dac0ac3c387df22525e5f94be680388325;
    uint256 internal constant VK_IC9_Y = 0x09c910a3c4fef2d61ec15fd69a9249c4ed7cf2a6112c4e3a0a9f181d8c22eafe;

    error PairingPrecompileFailed();
    error EcOpPrecompileFailed();
    error BadPublicInputsLength();

    /// @notice 验证一个批量证明（覆盖 4 条语句）。
    function verifyProof(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[] calldata _pubSignals
    ) external view returns (bool) {
        if (_pubSignals.length != NUM_PUBS) revert BadPublicInputsLength();
        // vk_x = IC0 + Σ pubSignals[i] · IC(i+1)（0x07 拒绝 ≥p 非规范标量
        // → 公开输入隐式域检查）
        uint256[2] memory vkx = [VK_IC0_X, VK_IC0_Y];
        uint256[2][10] memory ic;
        ic[0] = [VK_IC0_X, VK_IC0_Y];
        ic[1] = [VK_IC1_X, VK_IC1_Y];
        ic[2] = [VK_IC2_X, VK_IC2_Y];
        ic[3] = [VK_IC3_X, VK_IC3_Y];
        ic[4] = [VK_IC4_X, VK_IC4_Y];
        ic[5] = [VK_IC5_X, VK_IC5_Y];
        ic[6] = [VK_IC6_X, VK_IC6_Y];
        ic[7] = [VK_IC7_X, VK_IC7_Y];
        ic[8] = [VK_IC8_X, VK_IC8_Y];
        ic[9] = [VK_IC9_X, VK_IC9_Y];

        uint256[2] memory q;
        for (uint256 i = 0; i < _pubSignals.length; ++i) {
            q = ic[i + 1];
            vkx = _mulAdd(vkx, _pubSignals[i], q);
        }
        return _pairingCheck(_pA, _pB, _pC, vkx);
    }

    /// vk_x = p + s·q：先 0x07 求 q·s，再 0x06 加到 p。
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

    /// Groth16 配平：e(-A, B) · e(vk_x, γ) · e(C, δ) == e(α, β)。
    /// 分段拼接 bytes 以规避 stack too deep（不开 via-IR）。
    function _pairingCheck(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[2] memory vkx
    ) internal view returns (bool) {
        // EIP-197 每对 192B：G1(x, y) + G2(X_i, X_r, Y_i, Y_r)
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
