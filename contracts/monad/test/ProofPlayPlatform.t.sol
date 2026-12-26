// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {L1Bridge} from "../src/L1Bridge.sol";
import {L1Outbox} from "../src/L1Outbox.sol";
import {EscapeHatch} from "../src/EscapeHatch.sol";
import {IMagnetarVerifier} from "../src/IMagnetarVerifier.sol";
import {MagnetarVerifier} from "../src/MagnetarVerifier.sol";
import {ProofPlayInbox} from "../src/ProofPlayInbox.sol";
import {HouseVaultLP} from "../src/HouseVaultLP.sol";

contract ProofPlayPlatformTest is Test {
    uint256 internal constant OPERATOR_PK = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    address internal operatorSigner;
    bytes32 internal constant CHALLENGE_ROM_DIGEST =
        bytes32(uint256(0x4a7e1c2b90d35f61e8b2049f73a6c5d1082e4b97c6a1f3e59d02b74c8a16e999));

    address internal authority = address(0xA11CE);
    address internal player = address(0xB0B);
    address internal lpUser = address(0xCAFE);

    bytes32 internal constant ROLLUP_ROM_DIGEST =
        bytes32(uint256(0x8f4e2b91c07d5a34e18b6209f74a3c5d9012e8b47c6a1f3e59d02b74c8a16e3f));
    bytes32 internal constant GENESIS_STATE = bytes32(uint256(0x1111));
    bytes32 internal constant GENESIS_VAULT = bytes32(uint256(0x2222));

    L1Bridge internal bridge;
    L1Outbox internal outbox;
    MagnetarVerifier internal verifier;
    ProofPlayInbox internal inbox;
    EscapeHatch internal escapeHatch;
    HouseVaultLP internal houseVault;

    uint256[2] internal g1;
    uint256[2][2] internal g2;

    function setUp() public {
        g1 = [uint256(1), uint256(2)];
        g2 = [
            [
                11559732032986387107991004021392285783925812861821192530917403151452391805634,
                10857046999023057135944570762232829481370756359578518086990519993285655852781
            ],
            [
                4082367875863433681332203403145435568316851327593401208105741076214120093531,
                8495653923123431417604973247489272438418190587263600148770280649306958101930
            ]
        ];

        vm.startPrank(authority);
        bridge = new L1Bridge(authority);
        outbox = new L1Outbox(authority);
        verifier = new MagnetarVerifier(g1, g2, g2, g2, g1, g1);
        inbox = new ProofPlayInbox(
            authority,
            address(verifier),
            ROLLUP_ROM_DIGEST,
            GENESIS_STATE,
            GENESIS_VAULT
        );
        escapeHatch = new EscapeHatch(authority, address(bridge), address(inbox));
        houseVault = new HouseVaultLP(authority);

        outbox.setInbox(address(inbox));
        outbox.setBridge(address(bridge));
        inbox.setOutbox(address(outbox));
        bridge.setOutbox(address(outbox));
        inbox.setEscapeHatch(address(escapeHatch));
        outbox.setEscapeHatch(address(escapeHatch));
        bridge.setEscapeHatch(address(escapeHatch));
        escapeHatch.registerBalanceRoot(0, escapeHatch.emptyLeafHash(), 0);
        vm.stopPrank();

        vm.deal(player, 100 ether);
        vm.deal(lpUser, 500 ether);
        vm.deal(authority, 100 ether);

        operatorSigner = vm.addr(OPERATOR_PK);
        vm.startPrank(authority);
        inbox.setOperatorSigner(operatorSigner);
        inbox.setChallengeRomDigest(CHALLENGE_ROM_DIGEST);
        inbox.depositOperatorBond{value: 50 ether}();
        vm.stopPrank();
    }

    function _signTicket(
        ProofPlayInbox.SignedRoundTicket memory ticket
    ) internal view returns (ProofPlayInbox.SignedRoundTicket memory) {
        bytes32 digest = inbox.hashSignedRoundTicket(ticket);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OPERATOR_PK, digest);
        ticket.operatorSignature = abi.encodePacked(r, s, v);
        return ticket;
    }

    function _buildValidDevProof(
        bytes32 romDigest,
        bytes32 ramDigest,
        bytes32 pubOutDigest
    ) internal view returns (IMagnetarVerifier.Groth16Proof memory proof) {
        uint256 pubInput = verifier.computePublicInput(romDigest, ramDigest, pubOutDigest);
        uint256 scalarA = 3 + pubInput;
        uint256[3] memory mulIn = [g1[0], g1[1], scalarA];
        uint256[2] memory aPoint;
        assembly {
            if iszero(staticcall(gas(), 0x07, mulIn, 96, aPoint, 64)) {
                revert(0, 0)
            }
        }
        proof = IMagnetarVerifier.Groth16Proof({a: aPoint, b: g2, c: g1});
    }

    function testEndToEndDepositComposedMagnetarSettleAndEscapeReadiness() public {
        vm.prank(player);
        bridge.depositNative{value: 25 ether}(player);
        assertEq(address(bridge).balance, 25 ether);

        bytes32 postState = keccak256("post-state-epoch-1");
        bytes32 vaultRoot = keccak256("house-vault-epoch-1");
        bytes32 withdrawalRoot = keccak256("withdrawals-epoch-1");
        bytes32 deferredRoundAcc = keccak256("deferred-round-proofs-acc-1");
        bytes32 initRam = bytes32(uint256(0x9999));

        bytes32 epochDigest = inbox.computeEpochPublicOutputsDigest(
            1,
            GENESIS_STATE,
            postState,
            vaultRoot,
            withdrawalRoot,
            1
        );
        bytes32 composedPubOut = inbox.computeEffectiveSysCommit(epochDigest, deferredRoundAcc);
        IMagnetarVerifier.Groth16Proof memory proof = _buildValidDevProof(
            ROLLUP_ROM_DIGEST,
            initRam,
            composedPubOut
        );

        // Tampered deferredRoundAcc MUST fail verification
        vm.expectRevert(ProofPlayInbox.InvalidMagnetarProof.selector);
        inbox.settleEpochCheckpoint(
            1,
            GENESIS_STATE,
            postState,
            vaultRoot,
            withdrawalRoot,
            1,
            bytes32(uint256(0xbad)),
            initRam,
            proof
        );

        // Valid composed proof settles Epoch #1
        inbox.settleEpochCheckpoint(
            1,
            GENESIS_STATE,
            postState,
            vaultRoot,
            withdrawalRoot,
            1,
            deferredRoundAcc,
            initRam,
            proof
        );
        assertEq(inbox.lastEpochHeight(), 1);
        assertEq(inbox.currentStateRoot(), postState);
        assertEq(inbox.currentHouseVaultRoot(), vaultRoot);

        vm.prank(authority);
        escapeHatch.registerBalanceRoot(1, postState, 1);
        assertEq(escapeHatch.balanceRootCount(), 2);
    }

    function testHouseVaultLpYieldAndKellyCap() public {
        vm.prank(lpUser);
        uint256 shares = houseVault.depositNative{value: 200 ether}(lpUser);
        assertEq(shares, 200 ether);
        assertEq(houseVault.kellyMaxSinglePayout(), 3 ether);

        vm.prank(authority);
        houseVault.syncEpochYield{value: 20 ether}(1, 0, address(0), 5_000 ether);
        assertEq(houseVault.totalAssets(), 220 ether);

        uint256 balBefore = lpUser.balance;
        vm.prank(lpUser);
        uint256 redeemed = houseVault.redeem(100 ether, lpUser);
        assertEq(redeemed, 110 ether);
        assertEq(lpUser.balance - balBefore, 110 ether);
    }

    function testMentalMinesCensorshipTimeoutSlashesOperatorBondAndIsolatesHouseVault() public {
        vm.prank(lpUser);
        houseVault.depositNative{value: 200 ether}(lpUser);
        uint256 vaultBalBefore = address(houseVault).balance;

        bytes32 roundId = keccak256("mental-mines-round-1");
        ProofPlayInbox.SignedRoundTicket memory ticket = _signTicket(
            ProofPlayInbox.SignedRoundTicket({
                roundId: roundId,
                player: player,
                kind: ProofPlayInbox.RoundKind.MentalMinesTwoParty,
                gameCode: 2,
                wagerWei: 1 ether,
                maxPayoutWei: 5 ether,
                commitS: keccak256("pkS-pkP-deckRoot"),
                commitC: keccak256("D2-locked-25-cards"),
                targetBlock: 0,
                nonce: 1,
                expiryBlock: uint64(block.number + 300),
                operatorSignature: ""
            })
        );

        bytes memory evidence = hex"deadbeef01020304";
        uint256 playerBalBefore = player.balance;

        vm.prank(player);
        inbox.challengeCensoredRound{value: 0.5 ether}(ticket, evidence, 4 ether);

        // Cannot slash while challenge window is still active
        vm.roll(block.number + 150);
        vm.expectRevert(ProofPlayInbox.ChallengeWindowActive.selector);
        inbox.finalizeSlashedChallenge(roundId);

        // Roll 1 more block past deadline (151 total) -> anyone can slash
        vm.roll(block.number + 1);
        inbox.finalizeSlashedChallenge(roundId);

        // Player receives claimed payout (4 ether) + refunded challenger bond (0.5 ether)
        assertEq(player.balance - playerBalBefore, 4 ether);
        // 20% extra penalty on 4 ether = 0.8 ether
        assertEq(inbox.slashedPenaltyPool(), 0.8 ether);
        assertEq(inbox.operatorBond(), 50 ether - 4.8 ether);
        assertEq(inbox.reservedBond(), 0);
        // HouseVaultLP is 100% isolated from operator slashing
        assertEq(address(houseVault).balance, vaultBalBefore);
        assertTrue(inbox.settledRounds(roundId));

        // Replay challenge MUST revert
        vm.prank(player);
        vm.expectRevert(ProofPlayInbox.RoundAlreadySettled.selector);
        inbox.challengeCensoredRound{value: 0.5 ether}(ticket, evidence, 4 ether);
    }

    function testMaliciousPlayerAbortAfterMineDisprovenByMagnetarProof() public {
        bytes32 roundId = keccak256("mental-mines-forfeit-1");
        ProofPlayInbox.SignedRoundTicket memory ticket = _signTicket(
            ProofPlayInbox.SignedRoundTicket({
                roundId: roundId,
                player: player,
                kind: ProofPlayInbox.RoundKind.MentalMinesTwoParty,
                gameCode: 2,
                wagerWei: 1 ether,
                maxPayoutWei: 5 ether,
                commitS: keccak256("pkS-pkP-deckRoot-2"),
                commitC: keccak256("D2-locked-25-cards-2"),
                targetBlock: 0,
                nonce: 2,
                expiryBlock: uint64(block.number + 100),
                operatorSignature: ""
            })
        );

        bytes memory evidence = hex"cafebabe";
        bytes32 ticketHash = inbox.hashSignedRoundTicket(ticket);
        bytes32 evidenceHash = sha256(evidence);
        uint256 playerBalBefore = player.balance;

        vm.prank(player);
        inbox.challengeCensoredRound{value: 0.5 ether}(ticket, evidence, 3 ether);

        bytes32 initRam = bytes32(uint256(0x7777));
        bytes32 pubDigest = inbox.computeChallengePublicOutputsDigest(
            roundId,
            ticketHash,
            evidenceHash,
            0,
            true
        );
        IMagnetarVerifier.Groth16Proof memory proof = _buildValidDevProof(
            CHALLENGE_ROM_DIGEST,
            initRam,
            pubDigest
        );

        inbox.resolveChallengeWithProof(roundId, 0, true, initRam, proof);

        // Player loses challenger bond (0.5 ether) to operatorBond
        assertEq(playerBalBefore - player.balance, 0.5 ether);
        assertEq(inbox.operatorBond(), 50.5 ether);
        assertEq(inbox.reservedBond(), 0);
        assertTrue(inbox.settledRounds(roundId));

        // Double-resolve reverts
        vm.expectRevert(ProofPlayInbox.ChallengeNotOpen.selector);
        inbox.resolveChallengeWithProof(roundId, 0, true, initRam, proof);
    }

    function testSingleShotBlindTicketCommitPreimageCheckAndValidResolution() public {
        bytes memory clientSeed = bytes("secret-client-seed-abc123");
        bytes32 commitC = sha256(clientSeed);
        bytes32 roundId = keccak256("singleshot-dice-1");

        ProofPlayInbox.SignedRoundTicket memory ticket = _signTicket(
            ProofPlayInbox.SignedRoundTicket({
                roundId: roundId,
                player: player,
                kind: ProofPlayInbox.RoundKind.SingleShotBlindTicket,
                gameCode: 1,
                wagerWei: 1 ether,
                maxPayoutWei: 10 ether,
                commitS: sha256("server-seed-001"),
                commitC: commitC,
                targetBlock: 0,
                nonce: 3,
                expiryBlock: uint64(block.number + 100),
                operatorSignature: ""
            })
        );

        // Wrong preimage MUST revert
        vm.prank(player);
        vm.expectRevert(ProofPlayInbox.InvalidEvidence.selector);
        inbox.challengeCensoredRound{value: 0.5 ether}(ticket, bytes("wrong-seed"), 2 ether);

        // Valid preimage opens challenge
        uint256 playerBalBefore = player.balance;
        vm.prank(player);
        inbox.challengeCensoredRound{value: 0.5 ether}(ticket, clientSeed, 5 ether);

        bytes32 ticketHash = inbox.hashSignedRoundTicket(ticket);
        bytes32 initRam = bytes32(uint256(0x8888));
        bytes32 pubDigest = inbox.computeChallengePublicOutputsDigest(
            roundId,
            ticketHash,
            commitC,
            2 ether,
            false
        );
        IMagnetarVerifier.Groth16Proof memory proof = _buildValidDevProof(
            CHALLENGE_ROM_DIGEST,
            initRam,
            pubDigest
        );

        // Operator proves exact payout = 2 ether (lower than player claim of 5 ether)
        inbox.resolveChallengeWithProof(roundId, 2 ether, false, initRam, proof);

        // Player gets exact 2 ether + refunded 0.5 ether bond
        assertEq(player.balance - playerBalBefore, 2 ether);
        assertEq(inbox.operatorBond(), 48 ether);
    }

    function testOperatorBondCircuitBreakerPausesInboxWhenBelowMinimum() public {
        bytes32 roundId = keccak256("circuit-breaker-round-1");
        ProofPlayInbox.SignedRoundTicket memory ticket = _signTicket(
            ProofPlayInbox.SignedRoundTicket({
                roundId: roundId,
                player: player,
                kind: ProofPlayInbox.RoundKind.MentalMinesTwoParty,
                gameCode: 2,
                wagerWei: 5 ether,
                maxPayoutWei: 40 ether,
                commitS: keccak256("pkS-cb"),
                commitC: keccak256("d2-cb"),
                targetBlock: 0,
                nonce: 9,
                expiryBlock: uint64(block.number + 100),
                operatorSignature: ""
            })
        );

        vm.prank(player);
        inbox.challengeCensoredRound{value: 0.5 ether}(ticket, hex"01", 35 ether);

        vm.roll(block.number + 151);
        inbox.finalizeSlashedChallenge(roundId);

        // 50 - 35 - 7 = 8 ether < 10 ether MIN_OPERATOR_BOND -> paused!
        assertEq(inbox.operatorBond(), 8 ether);
        assertEq(inbox.slashedPenaltyPool(), 7 ether);
        assertTrue(inbox.paused());

        // Further challenges blocked while paused
        bytes32 roundId2 = keccak256("circuit-breaker-round-2");
        ProofPlayInbox.SignedRoundTicket memory ticket2 = _signTicket(
            ProofPlayInbox.SignedRoundTicket({
                roundId: roundId2,
                player: player,
                kind: ProofPlayInbox.RoundKind.MentalMinesTwoParty,
                gameCode: 2,
                wagerWei: 1 ether,
                maxPayoutWei: 5 ether,
                commitS: keccak256("pkS-cb2"),
                commitC: keccak256("d2-cb2"),
                targetBlock: 0,
                nonce: 10,
                expiryBlock: uint64(block.number + 200),
                operatorSignature: ""
            })
        );
        vm.prank(player);
        vm.expectRevert(abi.encodeWithSignature("IsPaused()"));
        inbox.challengeCensoredRound{value: 0.5 ether}(ticket2, hex"02", 1 ether);
    }
}
