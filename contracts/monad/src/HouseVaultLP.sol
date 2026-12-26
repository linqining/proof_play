// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity ^0.8.24;

import {AuthorityOwnable} from "./AuthorityOwnable.sol";

/// @title HouseVaultLP — Monad On-Chain House Bankroll & ppLP Share Vault
/// @notice Counterparty liquidity pool backing ProofPlay Originals and 1000x Futures:
///         - LPs stake native MON via `depositNative` to mint `ppLP` shares.
///         - Enforces Kelly single-round maximum exposure query (`kellyMaxSinglePayout = 1.5% TVL`).
///         - Authority/Sequencer settles net house profit (or loss) across epochs; LPs redeem
///           pro-rata MON via `redeem`.
contract HouseVaultLP is AuthorityOwnable {
    string public constant name = "ProofPlay House Vault LP";
    string public constant symbol = "ppLP";
    uint8 public constant decimals = 18;

    /// @notice Kelly single-round max net payout ratio = 1.50% (150 / 10,000).
    uint256 public constant KELLY_MAX_BPS = 150;
    uint256 public constant BPS_DENOM = 10_000;

    uint256 public totalShares;
    uint256 public totalPplayBurnedAccounting;
    mapping(address => uint256) public balanceOf;

    uint256 private _unlocked = 1;

    event LiquidityDeposited(
        address indexed sender,
        address indexed receiver,
        uint256 assets,
        uint256 shares
    );
    event LiquidityRedeemed(
        address indexed owner,
        address indexed receiver,
        uint256 shares,
        uint256 assets
    );
    event EpochHouseYieldRecorded(
        uint64 indexed epochHeight,
        int256 netHouseDeltaWei,
        uint256 pplayBurnedDelta,
        uint256 newTotalAssets
    );

    error ZeroAmount();
    error InsufficientShares();
    error InsufficientVaultLiquidity();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_unlocked != 1) revert Reentrancy();
        _unlocked = 2;
        _;
        _unlocked = 1;
    }

    constructor(address initialAuthority_) AuthorityOwnable(initialAuthority_) {}

    /// @notice Total MON assets currently backing `ppLP` shares.
    function totalAssets() public view returns (uint256) {
        return address(this).balance;
    }

    /// @notice Maximum single-round net payout allowed by the 1.5% Kelly circuit cap.
    function kellyMaxSinglePayout() public view returns (uint256) {
        return (address(this).balance * KELLY_MAX_BPS) / BPS_DENOM;
    }

    /// @notice Convert MON asset amount to `ppLP` shares at current NAV.
    function convertToShares(uint256 assets, uint256 priorAssets) public view returns (uint256) {
        if (totalShares == 0 || priorAssets == 0) {
            return assets;
        }
        return (assets * totalShares) / priorAssets;
    }

    /// @notice Convert `ppLP` shares to MON assets at current NAV.
    function convertToAssets(uint256 shares) public view returns (uint256) {
        if (totalShares == 0) return 0;
        return (shares * address(this).balance) / totalShares;
    }

    /// @notice Stake native MON and mint `ppLP` shares to `receiver`.
    function depositNative(
        address receiver
    ) external payable whenNotPaused nonReentrant returns (uint256 shares) {
        if (msg.value == 0) revert ZeroAmount();
        if (receiver == address(0)) revert ZeroAddress();

        uint256 priorAssets = address(this).balance - msg.value;
        shares = convertToShares(msg.value, priorAssets);
        if (shares == 0) revert ZeroAmount();

        totalShares += shares;
        balanceOf[receiver] += shares;
        emit LiquidityDeposited(msg.sender, receiver, msg.value, shares);
    }

    /// @notice Redeem `shares` of `ppLP` for underlying MON sent to `receiver`.
    function redeem(
        uint256 shares,
        address receiver
    ) external whenNotPaused nonReentrant returns (uint256 assets) {
        if (shares == 0) revert ZeroAmount();
        if (receiver == address(0)) revert ZeroAddress();
        if (balanceOf[msg.sender] < shares) revert InsufficientShares();

        assets = convertToAssets(shares);
        if (assets == 0 || assets > address(this).balance) {
            revert InsufficientVaultLiquidity();
        }

        balanceOf[msg.sender] -= shares;
        totalShares -= shares;

        (bool ok, ) = receiver.call{value: assets}("");
        if (!ok) revert TransferFailed();

        emit LiquidityRedeemed(msg.sender, receiver, shares, assets);
    }

    /// @notice Inject house edge profit (payable) or draw counterparty loss at epoch settlement.
    function syncEpochYield(
        uint64 epochHeight,
        uint256 lossPayoutWei,
        address lossReceiver,
        uint256 pplayBurnedDelta
    ) external payable onlyAuthority whenNotPaused nonReentrant {
        totalPplayBurnedAccounting += pplayBurnedDelta;
        int256 netDelta = int256(msg.value) - int256(lossPayoutWei);

        if (lossPayoutWei > 0) {
            if (lossReceiver == address(0)) revert ZeroAddress();
            if (lossPayoutWei > address(this).balance) revert InsufficientVaultLiquidity();
            (bool ok, ) = lossReceiver.call{value: lossPayoutWei}("");
            if (!ok) revert TransferFailed();
        }

        emit EpochHouseYieldRecorded(
            epochHeight,
            netDelta,
            pplayBurnedDelta,
            address(this).balance
        );
    }
}
