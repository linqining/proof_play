// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {L1Bridge} from "../src/L1Bridge.sol";
import {L1Outbox} from "../src/L1Outbox.sol";
import {EscapeHatch} from "../src/EscapeHatch.sol";
import {MagnetarVerifier} from "../src/MagnetarVerifier.sol";
import {ProofPlayInbox} from "../src/ProofPlayInbox.sol";
import {HouseVaultLP} from "../src/HouseVaultLP.sol";

/// @notice Deploy & wire the complete ProofPlay (MagnetarVM + Monad) settlement contract suite.
contract DeployProofPlay is Script {
    function run() external {
        uint256 deployerKey = vm.envOr(
            "PRIVATE_KEY",
            uint256(0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80)
        );
        address authority = vm.envOr("AUTHORITY_ADDRESS", vm.addr(deployerKey));
        bytes32 rollupRomDigest = vm.envOr(
            "ROLLUP_ROM_DIGEST",
            bytes32(uint256(0x8b8dbd1d8624c961d55c15dd352b5f2c2712607883053c72f272296303e0d611))
        );
        bytes32 challengeRomDigest = vm.envOr("CHALLENGE_ROM_DIGEST", rollupRomDigest);
        address operatorSigner = vm.envOr("OPERATOR_SIGNER", authority);
        uint256 initialBondWei = vm.envOr("OPERATOR_BOND_WEI", uint256(50 ether));
        bytes32 genesisStateRoot = vm.envOr(
            "GENESIS_STATE_ROOT",
            bytes32(uint256(0xf0b2a3ea4c120467e318d2b79b731f755d2016a392cd055fe48cbb0b3cd84ad7))
        );
        bytes32 genesisVaultRoot = vm.envOr(
            "GENESIS_VAULT_ROOT",
            bytes32(uint256(0x9e50e6bf32caf13134a95a5e55c035d664b5fb625ca31ba3eb90b0e9a5413c74))
        );

        uint256[2] memory g1 = [uint256(1), uint256(2)];
        uint256[2][2] memory g2 = [
            [
                11559732032986387107991004021392285783925812861821192530917403151452391805634,
                10857046999023057135944570762232829481370756359578518086990519993285655852781
            ],
            [
                4082367875863433681332203403145435568316851327593401208105741076214120093531,
                8495653923123431417604973247489272438418190587263600148770280649306958101930
            ]
        ];

        vm.startBroadcast(deployerKey);

        L1Bridge bridge = new L1Bridge(authority);
        L1Outbox outbox = new L1Outbox(authority);
        MagnetarVerifier verifier = new MagnetarVerifier(g1, g2, g2, g2, g1, g1);
        ProofPlayInbox inbox = new ProofPlayInbox(
            authority,
            address(verifier),
            rollupRomDigest,
            genesisStateRoot,
            genesisVaultRoot
        );
        EscapeHatch escapeHatch = new EscapeHatch(authority, address(bridge), address(inbox));
        HouseVaultLP houseVault = new HouseVaultLP(authority);

        outbox.setInbox(address(inbox));
        outbox.setBridge(address(bridge));
        inbox.setOutbox(address(outbox));
        bridge.setOutbox(address(outbox));
        inbox.setEscapeHatch(address(escapeHatch));
        outbox.setEscapeHatch(address(escapeHatch));
        bridge.setEscapeHatch(address(escapeHatch));
        inbox.setChallengeRomDigest(challengeRomDigest);
        inbox.setOperatorSigner(operatorSigner);
        inbox.depositOperatorBond{value: initialBondWei}();
        escapeHatch.registerBalanceRoot(0, escapeHatch.emptyLeafHash(), 0);

        vm.stopBroadcast();

        console2.log("ProofPlay Monad Settlement Suite Deployed:");
        console2.log("  L1Bridge        :", address(bridge));
        console2.log("  MagnetarVerifier:", address(verifier));
        console2.log("  ProofPlayInbox  :", address(inbox));
        console2.log("  L1Outbox        :", address(outbox));
        console2.log("  HouseVaultLP    :", address(houseVault));
        console2.log("  EscapeHatch     :", address(escapeHatch));
        console2.log("  OperatorSigner  :", operatorSigner);
        console2.log("  OperatorBondWei :", initialBondWei);
    }
}
