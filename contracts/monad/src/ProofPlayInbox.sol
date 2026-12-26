// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity ^0.8.24;

import {AuthorityOwnable} from "./AuthorityOwnable.sol";
import {IMagnetarVerifier} from "./IMagnetarVerifier.sol";

interface IEscapeHatchFrozen {
    function isFrozen() external view returns (bool);
}

interface IL1OutboxCommit {
    function commitRoot(
        uint64 l2Height,
        uint64 leafCount,
        bytes32 root,
        bool finalized
    ) external;
}

/// @title ProofPlayInbox — Validity Rollup Settlement & Anti-Abort Challenge Inbox on Monad
/// @notice Verifies MagnetarVM 120-bit ZK outer Groth16 proofs (including composed inner round
///         accumulators via `SYS_VERIFY_DEFERRED`) before advancing state/vault/withdrawal roots.
///         Also provides Layer-2 Anti-Censorship Timeout Slashing (`challengeCensoredRound`,
///         `resolveChallengeWithProof`, `finalizeSlashedChallenge`) backed by an isolated
///         Operator Bond so malicious censorship or server outages never affect `HouseVaultLP`.
contract ProofPlayInbox is AuthorityOwnable {
    struct BatchRecord {
        bytes32 root;
        uint64 throughOp;
        uint64 l1Block;
    }

    enum RoundKind {
        SingleShotBlindTicket,
        MentalMinesTwoParty
    }

    enum ChallengeStatus {
        None,
        Open,
        ResolvedByOperatorProof,
        SlashedAndPaid
    }

    /// @notice EIP-712 operator-signed blind round ticket.
    struct SignedRoundTicket {
        bytes32 roundId;
        address player;
        RoundKind kind;
        uint64 gameCode;
        uint256 wagerWei;
        uint256 maxPayoutWei;
        bytes32 commitS;
        bytes32 commitC;
        uint64 targetBlock;
        uint64 nonce;
        uint64 expiryBlock;
        bytes operatorSignature;
    }

    struct RoundChallenge {
        address player;
        bytes32 ticketHash;
        bytes32 evidenceHash;
        uint256 claimedPayoutWei;
        uint256 reservedAmountWei;
        uint256 challengerBondWei;
        uint64 deadlineBlock;
        ChallengeStatus status;
    }

    bytes internal constant COMPOSED_IO_DOMAIN = "magnetar-composed-io-v1";
    bytes32 public constant EIP712_DOMAIN_TYPEHASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 public constant EIP712_NAME_HASH = keccak256("ProofPlayInbox");
    bytes32 public constant EIP712_VERSION_HASH = keccak256("2");
    bytes32 public constant SIGNED_ROUND_TICKET_TYPEHASH = keccak256(
        "SignedRoundTicket(bytes32 roundId,address player,uint8 kind,uint64 gameCode,uint256 wagerWei,uint256 maxPayoutWei,bytes32 commitS,bytes32 commitC,uint64 targetBlock,uint64 nonce,uint64 expiryBlock)"
    );
    uint256 internal constant SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    uint64 public constant DEFAULT_CHALLENGE_WINDOW_BLOCKS = 150;
    uint256 public constant CHALLENGER_BOND = 0.5 ether;
    uint256 public constant SLASH_PENALTY_BPS = 2_000;
    uint256 public constant MIN_OPERATOR_BOND = 10 ether;

    IMagnetarVerifier public immutable magnetarVerifier;
    bytes32 public immutable rollupRomDigest;

    bytes32 public challengeRomDigest;
    address public operatorSigner;
    uint64 public challengeWindowBlocks;

    uint256 public operatorBond;
    uint256 public reservedBond;
    uint256 public slashedPenaltyPool;

    IL1OutboxCommit public outbox;
    address public escapeHatch;

    uint64 public lastEpochHeight;
    bytes32 public currentStateRoot;
    bytes32 public currentHouseVaultRoot;

    /// @notice Compatible with `EscapeHatch.IL1Inbox.batches(uint64)`.
    mapping(uint64 index => BatchRecord) public batches;

    /// @notice Replay guard preventing a challenged/settled round from ever paying twice.
    mapping(bytes32 roundId => bool) public settledRounds;

    /// @notice Active and historical anti-censorship round challenges.
    mapping(bytes32 roundId => RoundChallenge) public challenges;

    event OutboxSet(address indexed outbox);
    event EscapeHatchSet(address indexed escapeHatch);
    event OperatorSignerSet(address indexed signer);
    event ChallengeRomDigestSet(bytes32 indexed romDigest);
    event ChallengeWindowBlocksSet(uint64 windowBlocks);
    event OperatorBondDeposited(address indexed from, uint256 amount, uint256 newBond);
    event OperatorBondWithdrawn(address indexed to, uint256 amount, uint256 remainingBond);
    event OperatorBondCircuitBreakerTriggered(uint256 remainingFreeBond, uint256 minRequired);
    event RoundChallenged(
        bytes32 indexed roundId,
        address indexed player,
        RoundKind kind,
        uint256 claimedPayoutWei,
        bytes32 evidenceHash,
        uint64 deadlineBlock
    );
    event ChallengeResolved(
        bytes32 indexed roundId,
        address indexed player,
        uint256 provenPayoutWei,
        bool challengerFraudulent
    );
    event ChallengeSlashed(
        bytes32 indexed roundId,
        address indexed player,
        uint256 payoutWei,
        uint256 penaltyWei
    );
    event EpochSettled(
        uint64 indexed epochHeight,
        bytes32 indexed postStateRoot,
        bytes32 houseVaultRoot,
        bytes32 withdrawalRoot,
        uint64 withdrawalLeafCount,
        bytes32 deferredRoundAcc
    );

    error OutboxAlreadySet();
    error OutboxNotSet();
    error EscapeHatchAlreadySet();
    error Frozen();
    error OutOfOrder();
    error StateRootChainBroken();
    error InvalidMagnetarProof();
    error InvalidChallengeWindow();
    error InvalidChallengerBond();
    error InvalidPlayer();
    error TicketExpired();
    error RoundAlreadySettled();
    error ChallengeAlreadyExists();
    error ChallengeNotOpen();
    error ChallengeWindowExpired();
    error ChallengeWindowActive();
    error InvalidClaimAmount();
    error InvalidSignature();
    error InvalidEvidence();
    error TargetBlockNotReached();
    error InsufficientOperatorBond();
    error InvalidProvenPayout();
    error TransferFailed();

    modifier whenNotFrozen() {
        if (escapeHatch != address(0) && IEscapeHatchFrozen(escapeHatch).isFrozen()) {
            revert Frozen();
        }
        _;
    }

    constructor(
        address initialAuthority_,
        address magnetarVerifier_,
        bytes32 rollupRomDigest_,
        bytes32 genesisStateRoot_,
        bytes32 genesisHouseVaultRoot_
    ) AuthorityOwnable(initialAuthority_) {
        if (magnetarVerifier_ == address(0)) revert ZeroAddress();
        magnetarVerifier = IMagnetarVerifier(magnetarVerifier_);
        rollupRomDigest = rollupRomDigest_;
        challengeRomDigest = rollupRomDigest_;
        operatorSigner = initialAuthority_;
        challengeWindowBlocks = DEFAULT_CHALLENGE_WINDOW_BLOCKS;
        currentStateRoot = genesisStateRoot_;
        currentHouseVaultRoot = genesisHouseVaultRoot_;
    }

    function setOutbox(address outbox_) external onlyAuthority {
        if (outbox_ == address(0)) revert ZeroAddress();
        if (address(outbox) != address(0)) revert OutboxAlreadySet();
        outbox = IL1OutboxCommit(outbox_);
        emit OutboxSet(outbox_);
    }

    function setEscapeHatch(address escapeHatch_) external onlyAuthority {
        if (escapeHatch_ == address(0)) revert ZeroAddress();
        if (escapeHatch != address(0)) revert EscapeHatchAlreadySet();
        escapeHatch = escapeHatch_;
        emit EscapeHatchSet(escapeHatch_);
    }

    function setOperatorSigner(address signer_) external onlyAuthority {
        if (signer_ == address(0)) revert ZeroAddress();
        operatorSigner = signer_;
        emit OperatorSignerSet(signer_);
    }

    function setChallengeRomDigest(bytes32 digest_) external onlyAuthority {
        challengeRomDigest = digest_;
        emit ChallengeRomDigestSet(digest_);
    }

    function setChallengeWindowBlocks(uint64 blocks_) external onlyAuthority {
        if (blocks_ < 1 || blocks_ > 3600) revert InvalidChallengeWindow();
        challengeWindowBlocks = blocks_;
        emit ChallengeWindowBlocksSet(blocks_);
    }

    function depositOperatorBond() external payable {
        operatorBond += msg.value;
        emit OperatorBondDeposited(msg.sender, msg.value, operatorBond);
    }

    function withdrawOperatorBond(uint256 amount) external onlyAuthority {
        if (amount > operatorBond - reservedBond) revert InsufficientOperatorBond();
        uint256 remainingFree = operatorBond - amount - reservedBond;
        if (!paused && remainingFree < MIN_OPERATOR_BOND) revert InsufficientOperatorBond();
        operatorBond -= amount;
        (bool ok,) = payable(authority).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit OperatorBondWithdrawn(authority, amount, operatorBond);
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                EIP712_DOMAIN_TYPEHASH,
                EIP712_NAME_HASH,
                EIP712_VERSION_HASH,
                block.chainid,
                address(this)
            )
        );
    }

    function hashSignedRoundTicket(SignedRoundTicket calldata ticket) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                SIGNED_ROUND_TICKET_TYPEHASH,
                ticket.roundId,
                ticket.player,
                uint8(ticket.kind),
                ticket.gameCode,
                ticket.wagerWei,
                ticket.maxPayoutWei,
                ticket.commitS,
                ticket.commitC,
                ticket.targetBlock,
                ticket.nonce,
                ticket.expiryBlock
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    /// @notice Compute canonical 32-byte digest committed by `guest-challenge` (`proofplay.challenge.v1`).
    function computeChallengePublicOutputsDigest(
        bytes32 roundId,
        bytes32 ticketHash,
        bytes32 evidenceHash,
        uint256 provenPayoutWei,
        bool challengerFraudulent
    ) public view returns (bytes32) {
        return sha256(
            abi.encodePacked(
                "proofplay.challenge.v1",
                uint64(block.chainid),
                roundId,
                ticketHash,
                evidenceHash,
                provenPayoutWei,
                uint8(challengerFraudulent ? 1 : 0)
            )
        );
    }

    function _recoverSigner(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) revert InvalidSignature();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        if (v != 27 && v != 28) revert InvalidSignature();
        if (uint256(s) > SECP256K1_HALF_N) revert InvalidSignature();
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert InvalidSignature();
        return signer;
    }

    /// @notice 1. Player opens an anti-censorship challenge on Monad backed by an EIP-712 blind ticket.
    function challengeCensoredRound(
        SignedRoundTicket calldata ticket,
        bytes calldata evidence,
        uint256 claimedPayoutWei
    ) external payable whenNotPaused whenNotFrozen {
        if (msg.value != CHALLENGER_BOND) revert InvalidChallengerBond();
        if (msg.sender != ticket.player) revert InvalidPlayer();
        if (block.number > ticket.expiryBlock) revert TicketExpired();
        if (settledRounds[ticket.roundId]) revert RoundAlreadySettled();
        if (challenges[ticket.roundId].status != ChallengeStatus.None) revert ChallengeAlreadyExists();
        if (claimedPayoutWei == 0 || claimedPayoutWei > ticket.maxPayoutWei) revert InvalidClaimAmount();

        bytes32 ticketHash = hashSignedRoundTicket(ticket);
        if (_recoverSigner(ticketHash, ticket.operatorSignature) != operatorSigner) {
            revert InvalidSignature();
        }

        if (ticket.kind == RoundKind.SingleShotBlindTicket) {
            if (evidence.length == 0 || sha256(evidence) != ticket.commitC) revert InvalidEvidence();
            if (ticket.targetBlock != 0 && block.number <= ticket.targetBlock) {
                revert TargetBlockNotReached();
            }
        } else {
            if (evidence.length == 0) revert InvalidEvidence();
        }

        uint256 freeBond = operatorBond - reservedBond;
        if (freeBond < claimedPayoutWei) revert InsufficientOperatorBond();
        uint256 penalty = (claimedPayoutWei * SLASH_PENALTY_BPS) / 10_000;
        uint256 toReserve = claimedPayoutWei + penalty;
        if (toReserve > freeBond) {
            toReserve = freeBond;
        }
        reservedBond += toReserve;

        bytes32 evidenceHash = sha256(evidence);
        uint64 deadlineBlock = uint64(block.number) + challengeWindowBlocks;
        challenges[ticket.roundId] = RoundChallenge({
            player: ticket.player,
            ticketHash: ticketHash,
            evidenceHash: evidenceHash,
            claimedPayoutWei: claimedPayoutWei,
            reservedAmountWei: toReserve,
            challengerBondWei: msg.value,
            deadlineBlock: deadlineBlock,
            status: ChallengeStatus.Open
        });

        emit RoundChallenged(
            ticket.roundId,
            ticket.player,
            ticket.kind,
            claimedPayoutWei,
            evidenceHash,
            deadlineBlock
        );
    }

    /// @notice 2. Operator defends within `challengeWindowBlocks` using a MagnetarVM ZK proof.
    function resolveChallengeWithProof(
        bytes32 roundId,
        uint256 provenPayoutWei,
        bool challengerFraudulent,
        bytes32 initialRamDigest,
        IMagnetarVerifier.Groth16Proof calldata proof
    ) external {
        RoundChallenge storage ch = challenges[roundId];
        if (ch.status != ChallengeStatus.Open) revert ChallengeNotOpen();
        if (block.number > ch.deadlineBlock) revert ChallengeWindowExpired();
        if (provenPayoutWei > ch.claimedPayoutWei) revert InvalidProvenPayout();
        if (challengerFraudulent && provenPayoutWei != 0) revert InvalidProvenPayout();

        bytes32 challengeDigest = computeChallengePublicOutputsDigest(
            roundId,
            ch.ticketHash,
            ch.evidenceHash,
            provenPayoutWei,
            challengerFraudulent
        );

        bool ok = magnetarVerifier.verifyProof(
            challengeRomDigest,
            initialRamDigest,
            challengeDigest,
            proof
        );
        if (!ok) revert InvalidMagnetarProof();

        ch.status = ChallengeStatus.ResolvedByOperatorProof;
        settledRounds[roundId] = true;
        reservedBond -= ch.reservedAmountWei;

        if (challengerFraudulent) {
            // Forfeit anti-spam challenger bond to operator
            operatorBond += ch.challengerBondWei;
        } else {
            if (provenPayoutWei > 0) {
                operatorBond -= provenPayoutWei;
            }
            uint256 refund = provenPayoutWei + ch.challengerBondWei;
            (bool sent,) = payable(ch.player).call{value: refund}("");
            if (!sent) revert TransferFailed();
        }

        emit ChallengeResolved(roundId, ch.player, provenPayoutWei, challengerFraudulent);
    }

    /// @notice 3. Permissionless timeout slashing once `block.number > challenge.deadlineBlock`.
    function finalizeSlashedChallenge(bytes32 roundId) external {
        RoundChallenge storage ch = challenges[roundId];
        if (ch.status != ChallengeStatus.Open) revert ChallengeNotOpen();
        if (block.number <= ch.deadlineBlock) revert ChallengeWindowActive();

        ch.status = ChallengeStatus.SlashedAndPaid;
        settledRounds[roundId] = true;
        reservedBond -= ch.reservedAmountWei;

        uint256 payout = ch.claimedPayoutWei;
        operatorBond -= payout;
        uint256 penalty = (payout * SLASH_PENALTY_BPS) / 10_000;
        if (penalty > operatorBond) {
            penalty = operatorBond;
        }
        operatorBond -= penalty;
        slashedPenaltyPool += penalty;

        uint256 totalPlayerReceive = payout + ch.challengerBondWei;
        (bool sent,) = payable(ch.player).call{value: totalPlayerReceive}("");
        if (!sent) revert TransferFailed();

        uint256 remainingFree = operatorBond - reservedBond;
        if (remainingFree < MIN_OPERATOR_BOND) {
            paused = true;
            emit OperatorBondCircuitBreakerTriggered(remainingFree, MIN_OPERATOR_BOND);
        }

        emit ChallengeSlashed(roundId, ch.player, payout, penalty);
    }

    /// @notice Compute the 32-byte user epoch digest committed by `guest-rollup-batch`.
    function computeEpochPublicOutputsDigest(
        uint64 epochHeight,
        bytes32 prevStateRoot,
        bytes32 postStateRoot,
        bytes32 houseVaultRoot,
        bytes32 withdrawalRoot,
        uint64 withdrawalLeafCount
    ) public view returns (bytes32) {
        return sha256(
            abi.encodePacked(
                "proofplay.epoch.v1",
                uint64(block.chainid),
                epochHeight,
                prevStateRoot,
                postStateRoot,
                houseVaultRoot,
                withdrawalRoot,
                withdrawalLeafCount
            )
        );
    }

    /// @notice Compute the effective outer `SYS_COMMIT` digest (composed with `deferredRoundAcc` when non-zero).
    function computeEffectiveSysCommit(
        bytes32 epochDigest,
        bytes32 deferredRoundAcc
    ) public pure returns (bytes32) {
        if (deferredRoundAcc == bytes32(0)) {
            return epochDigest;
        }
        return sha256(abi.encodePacked(COMPOSED_IO_DOMAIN, epochDigest, deferredRoundAcc));
    }

    /// @notice Settle an Epoch Rollup checkpoint verified by MagnetarVerifier on Monad.
    function settleEpochCheckpoint(
        uint64 epochHeight,
        bytes32 prevStateRoot,
        bytes32 postStateRoot,
        bytes32 houseVaultRoot,
        bytes32 withdrawalRoot,
        uint64 withdrawalLeafCount,
        bytes32 deferredRoundAcc,
        bytes32 initialRamDigest,
        IMagnetarVerifier.Groth16Proof calldata proof
    ) external whenNotPaused whenNotFrozen {
        if (epochHeight != lastEpochHeight + 1) revert OutOfOrder();
        if (prevStateRoot != currentStateRoot) revert StateRootChainBroken();

        bytes32 epochDigest = computeEpochPublicOutputsDigest(
            epochHeight,
            prevStateRoot,
            postStateRoot,
            houseVaultRoot,
            withdrawalRoot,
            withdrawalLeafCount
        );
        bytes32 publicOutputsDigest = computeEffectiveSysCommit(epochDigest, deferredRoundAcc);

        bool ok = magnetarVerifier.verifyProof(
            rollupRomDigest,
            initialRamDigest,
            publicOutputsDigest,
            proof
        );
        if (!ok) revert InvalidMagnetarProof();

        currentStateRoot = postStateRoot;
        currentHouseVaultRoot = houseVaultRoot;
        lastEpochHeight = epochHeight;

        batches[epochHeight] = BatchRecord({
            root: postStateRoot,
            throughOp: epochHeight,
            l1Block: uint64(block.number)
        });

        if (withdrawalRoot != bytes32(0)) {
            if (address(outbox) == address(0)) revert OutboxNotSet();
            outbox.commitRoot(epochHeight, withdrawalLeafCount, withdrawalRoot, true);
        }

        emit EpochSettled(
            epochHeight,
            postStateRoot,
            houseVaultRoot,
            withdrawalRoot,
            withdrawalLeafCount,
            deferredRoundAcc
        );
    }
}
