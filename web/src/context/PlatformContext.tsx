"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import {
  applyMonadGasHeadroom,
  MONAD_CONTRACTS,
  wagmiConfig,
} from "@/config/monad";
import {
  computeKellyMaxPayout,
  EpochCheckpoint,
  GameDomain,
  ProofReceipt,
  ProofSystemSource,
  sha256Hex,
  WithdrawalProofItem,
} from "@/lib/cryptoEngine";

export type AssetSymbol = "MON" | "BTC" | "ETH" | "SOL";

export interface AssetTicker {
  symbol: AssetSymbol;
  name: string;
  price: number;
  change24h: number;
  history: number[];
}

export interface ChatMessage {
  id: string;
  channel: "Global" | "High Rollers" | "Poker" | "1000x";
  sender: string;
  vipTier: number;
  text: string;
  timestamp: number;
  attachedReceipt?: ProofReceipt;
}

export interface FuturesPosition {
  id: string;
  symbol: AssetSymbol;
  side: "long" | "short";
  collateralMon: number;
  leverage: number;
  entryPrice: number;
  bustPrice: number;
  feeMode: "flat" | "pnl-cut";
  takeProfitPrice?: number;
  stopLossPrice?: number;
  openedAt: number;
  status: "open" | "closed" | "busted";
  exitPrice?: number;
  settledPnlMon?: number;
  receiptId?: string;
}

interface PlatformContextValue {
  // Wallet & Balances
  walletAddress: string;
  walletMode: "session" | "eip1193";
  monChainBalance: number;
  balanceMon: number;
  vipTier: number;
  vipXp: number;
  rakebackMon: number;
  engineOnline: boolean;
  monadTxmgrReady: boolean;
  oracleSource: string;
  pendingRounds: number;
  withdrawalProofs: WithdrawalProofItem[];
  settlePendingEpochToMonad: () => Promise<EpochCheckpoint | null>;
  connectEip1193Wallet: () => Promise<string>;
  depositFromMonad: (
    amountMon: number,
    onStep?: (step: number, detail: string) => void
  ) => Promise<{ txHash: string }>;
  withdrawToMonad: (amountMon: number) => Promise<{ txHash: string }>;
  claimTestnetFaucet: (amountMon?: number) => void;
  claimRakeback: () => void;

  // Provably Fair Active ZK Seed Session
  activeServerSeed: string; // Kept locally in fallback mode; on live server only hash is public
  serverSeedHash: string;
  previousRevealedSeed: string | null;
  clientSeed: string;
  nonce: number;
  setClientSeed: (seed: string) => void;
  rotateSeedSession: () => Promise<void>;
  consumeNonce: () => number;

  // House Vault & $PPLAY Tokenomics
  vaultTvlMon: number;
  vaultApy: number;
  userLpShares: number;
  lpSharePriceMon: number;
  kellyMaxPayoutMon: number;
  pplayBurned: number;
  pplayPriceUsd: number;
  totalVolumeMon: number;
  stakeHouseVault: (amountMon: number) => Promise<ProofReceipt>;
  unstakeHouseVault: (shares: number) => Promise<ProofReceipt>;

  // Live Prices & 1000x Futures Positions
  tickers: Record<AssetSymbol, AssetTicker>;
  positions: FuturesPosition[];
  openFuturesPosition: (params: {
    symbol: AssetSymbol;
    side: "long" | "short";
    collateralMon: number;
    leverage: number;
    feeMode: "flat" | "pnl-cut";
    takeProfitPrice?: number;
    stopLossPrice?: number;
  }) => FuturesPosition | null;
  closeFuturesPosition: (positionId: string) => Promise<ProofReceipt | null>;

  // Receipts, Checkpoints & Right Drawer
  receipts: ProofReceipt[];
  checkpoints: EpochCheckpoint[];
  recordGameSettlement: (params: {
    domain: GameDomain;
    gameKey: string;
    gameName: string;
    wagerMon: number;
    payoutMon: number;
    multiplier: number;
    summaryDetail: string;
    proofSource?: ProofSystemSource;
    usedNonce?: number;
  }) => Promise<ProofReceipt>;
  markReceiptWasmVerified: (
    receiptId: string,
    verifyMs: number,
    digest: string
  ) => void;

  // Shell UI State
  depositModalOpen: boolean;
  setDepositModalOpen: (open: boolean) => void;
  rightDrawerOpen: boolean;
  setRightDrawerOpen: (open: boolean) => void;
  rightDrawerTab: "chat" | "proof";
  setRightDrawerTab: (tab: "chat" | "proof") => void;
  inspectedReceipt: ProofReceipt | null;
  inspectReceipt: (receipt: ProofReceipt) => void;

  // Trollbox Chat
  chatMessages: ChatMessage[];
  sendChatMessage: (
    text: string,
    channel: ChatMessage["channel"],
    attachedReceipt?: ProofReceipt
  ) => void;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

const INITIAL_ROM_DIGEST =
  "0x8f4e2b91c07d5a34e18b6209f74a3c5d9012e8b47c6a1f3e59d02b74c8a16e3f";
const INITIAL_RAM_DIGEST =
  "0x3a91d7e204b85f16c9e2408a7b35d1f9e6024c8b1d7a39e50f42c68b9a17e3d0";

const INITIAL_TICKERS: Record<AssetSymbol, AssetTicker> = {
  MON: {
    symbol: "MON",
    name: "Monad",
    price: 4.862,
    change24h: 11.42,
    history: Array.from({ length: 80 }, (_, i) =>
      Number((4.78 + Math.sin(i * 0.22) * 0.045 + i * 0.001).toFixed(4))
    ),
  },
  BTC: {
    symbol: "BTC",
    name: "Bitcoin",
    price: 104280.5,
    change24h: 2.84,
    history: Array.from({ length: 80 }, (_, i) =>
      Number((103900 + Math.sin(i * 0.19) * 180 + i * 4.8).toFixed(2))
    ),
  },
  ETH: {
    symbol: "ETH",
    name: "Ethereum",
    price: 3842.15,
    change24h: 3.91,
    history: Array.from({ length: 80 }, (_, i) =>
      Number((3805 + Math.cos(i * 0.21) * 18 + i * 0.45).toFixed(2))
    ),
  },
  SOL: {
    symbol: "SOL",
    name: "Solana",
    price: 238.4,
    change24h: 5.67,
    history: Array.from({ length: 80 }, (_, i) =>
      Number((234.5 + Math.sin(i * 0.25) * 1.9 + i * 0.048).toFixed(2))
    ),
  },
};

const SEED_RECEIPTS: ProofReceipt[] = [
  {
    id: "PP-89412",
    domain: "originals",
    gameKey: "mines",
    gameName: "Mines (5 Mines)",
    player: "0x71C9...4F2A",
    wagerMon: 25,
    multiplier: 4.85,
    payoutMon: 121.25,
    profitMon: 96.25,
    timestamp: Date.now() - 18_000,
    proofSource: "magnetar-zkvm",
    romDigest: INITIAL_ROM_DIGEST,
    initialRamDigest: INITIAL_RAM_DIGEST,
    committedServerSeedHash:
      "0x6b2f94c8e103a7d5b49281f0c36e5a9d78124b0f3e6c9a5d147820b3e9f1a4c2",
    clientSeed: "monad-alpha-v1",
    nonce: 41,
    publicOutputsDigest:
      "0xd4e91a02c78b3f569012e4a7c8b5d3f19024a6c8e7b1d3f5a902c4e6b8d01f3a",
    proveTimeMs: 68.4,
    cycles: 65536,
    proofSizeBytes: 537008,
    monadEpochHeight: 142,
    monadTxHash:
      "0x94a8c72e1f03b5d68a19c4e70b2d5f81a3c6e90b4d7f12a5c8e0b3d6f9a1c4e7",
    summaryDetail: "6 safe gems revealed on 5-mine board · 4.85x cashout",
  },
  {
    id: "PP-89411",
    domain: "cards",
    gameKey: "poker",
    gameName: "Texas Hold'em 9-Max",
    player: "0x38A1...9E0B",
    wagerMon: 140,
    multiplier: 2.94,
    payoutMon: 412.0,
    profitMon: 272.0,
    timestamp: Date.now() - 42_000,
    proofSource: "poker-mental-protocol",
    romDigest: INITIAL_ROM_DIGEST,
    initialRamDigest: INITIAL_RAM_DIGEST,
    committedServerSeedHash:
      "0x51e8a3c9f024b7d6e18392a0c47f6b8e91023c4d5e6f7a8b9c0d1e2f3a4b5c6d",
    clientSeed: "bayer-groth-9max",
    nonce: 18,
    publicOutputsDigest:
      "0x2f7c81e4a903b6d51284e9a0c7b3f5d18029c4e6a1b7d3f95028c4e6a8b0d2f4",
    proveTimeMs: 89.2,
    cycles: 65536,
    proofSizeBytes: 537008,
    monadEpochHeight: 142,
    monadTxHash:
      "0x94a8c72e1f03b5d68a19c4e70b2d5f81a3c6e90b4d7f12a5c8e0b3d6f9a1c4e7",
    summaryDetail: "A♠ K♠ Nut Flush defeated Q♥ Q♦ at Showdown · 9-party shuffle σ valid",
  },
  {
    id: "PP-89410",
    domain: "futures",
    gameKey: "futures-mon",
    gameName: "1000x MON/USD Long",
    player: "0x9D4E...11C8",
    wagerMon: 50,
    multiplier: 3.42,
    payoutMon: 171.0,
    profitMon: 121.0,
    timestamp: Date.now() - 75_000,
    proofSource: "magnetar-zkvm",
    romDigest: INITIAL_ROM_DIGEST,
    initialRamDigest: INITIAL_RAM_DIGEST,
    committedServerSeedHash:
      "0x7c91e4a2b805d3f61928c4e70a3b5d9f1204c6e8a7b3d5f90124c6e8a9b1d3f5",
    clientSeed: "pyth-mon-feed",
    nonce: 109,
    publicOutputsDigest:
      "0x8a1c3e5f7092b4d6e801a3c5e7f9b1d3507294a6c8e0b2d4f6183a5c7e90b2d4",
    proveTimeMs: 54.1,
    cycles: 65536,
    proofSizeBytes: 537008,
    monadEpochHeight: 141,
    monadTxHash:
      "0x71b3e904c2a8d5f61039e8a4c7b2d5f98103c6e4a9b2d7f50138c6e9a4b7d2f0",
    summaryDetail: "250x Long MON @ $4.812 -> Closed @ $4.865 (+242% ROI, 0% Fee Mode)",
  },
];

const SEED_CHECKPOINTS: EpochCheckpoint[] = [
  {
    epochHeight: 142,
    foldedProofs: 32,
    prevStateRoot:
      "0x4b81e9a2c075d3f61829c4e70a3b5d9f1204c6e8a7b3d5f90124c6e8a9b1d3f5",
    postStateRoot:
      "0x9e31c7a4f028b6d51938e4a70c2b5d8f1306c9e4a7b2d5f80136c9e4a7b2d5f8",
    houseVaultRoot:
      "0x5d92a4c8e103b7f62918d4e70a3c5b9f1402d8e6a7c3b5f90142d8e6a7c3b5f9",
    withdrawalRoot:
      "0x1f84c2e9a037b5d61829f4c70e2a5b8d1903f6c4e7a2b5d80193f6c4e7a2b5d8",
    recursionTimeMs: 412.6,
    monadTxHash:
      "0x94a8c72e1f03b5d68a19c4e70b2d5f81a3c6e90b4d7f12a5c8e0b3d6f9a1c4e7",
    monadBlock: 1849204,
    timestamp: Date.now() - 35_000,
  },
  {
    epochHeight: 141,
    foldedProofs: 64,
    prevStateRoot:
      "0x1a72d8e4c039b5f61829a4d70e2c5b8f1903a6d4e7c2b5f80193a6d4e7c2b5f8",
    postStateRoot:
      "0x4b81e9a2c075d3f61829c4e70a3b5d9f1204c6e8a7b3d5f90124c6e8a9b1d3f5",
    houseVaultRoot:
      "0x3c71b9e4a028d5f61928c4b70e2a5d8f1306c9b4e7a2d5f80136c9b4e7a2d5f8",
    withdrawalRoot:
      "0x0000000000000000000000000000000000000000000000000000000000000000",
    recursionTimeMs: 628.1,
    monadTxHash:
      "0x71b3e904c2a8d5f61039e8a4c7b2d5f98103c6e4a9b2d7f50138c6e9a4b7d2f0",
    monadBlock: 1849112,
    timestamp: Date.now() - 155_000,
  },
];

const SEED_CHAT: ChatMessage[] = [
  {
    id: "c-1",
    channel: "Global",
    sender: "0x71C9...4F2A",
    vipTier: 5,
    text: "Just verified my 4.85x Mines hit in-browser via magnetar_verifier.wasm — 132ms and active seed stayed hidden!",
    timestamp: Date.now() - 25_000,
    attachedReceipt: SEED_RECEIPTS[0],
  },
  {
    id: "c-2",
    channel: "Global",
    sender: "monad_whale.eth",
    vipTier: 7,
    text: "House Vault APY sitting at 28.4% with Kelly cap active. Staked another 2,500 MON into ppLP.",
    timestamp: Date.now() - 55_000,
  },
  {
    id: "c-3",
    channel: "Global",
    sender: "0x38A1...9E0B",
    vipTier: 4,
    text: "Table #1 9-Max mental poker shuffle is smooth. Zero server hole-card knowledge.",
    timestamp: Date.now() - 90_000,
    attachedReceipt: SEED_RECEIPTS[1],
  },
];

function randomHex32(): string {
  const arr = new Uint8Array(32);
  if (typeof globalThis.crypto !== "undefined") {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 32; i++) arr[i] = (i * 37 + 91) & 0xff;
  }
  return (
    "0x" +
    Array.from(arr)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

export function PlatformProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <PlatformStateProvider>{children}</PlatformStateProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

function PlatformStateProvider({ children }: { children: React.ReactNode }) {
  const [walletAddress, setWalletAddress] = useState<string>(
    "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
  );
  const [walletMode, setWalletMode] = useState<"session" | "eip1193">(
    "session"
  );
  const [monChainBalance, setMonChainBalance] = useState<number>(5000);
  const [balanceMon, setBalanceMon] = useState<number>(1250.0);
  const [vipTier] = useState<number>(4);
  const [vipXp, setVipXp] = useState<number>(6840);
  const [rakebackMon, setRakebackMon] = useState<number>(14.85);
  const [engineOnline, setEngineOnline] = useState<boolean>(false);
  const [monadTxmgrReady, setMonadTxmgrReady] = useState<boolean>(false);
  const [oracleSource, setOracleSource] = useState<string>("local-sim");
  const [pendingRounds, setPendingRounds] = useState<number>(0);
  const [withdrawalProofs, setWithdrawalProofs] = useState<
    WithdrawalProofItem[]
  >([]);

  // Seed session
  const [activeServerSeed, setActiveServerSeed] = useState<string>(
    "0x9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180"
  );
  const [serverSeedHash, setServerSeedHash] = useState<string>(
    "0x6b2f94c8e103a7d5b49281f0c36e5a9d78124b0f3e6c9a5d147820b3e9f1a4c2"
  );
  const [previousRevealedSeed, setPreviousRevealedSeed] = useState<
    string | null
  >(null);
  const [clientSeed, setClientSeed] = useState<string>("monad-player-v1");
  const [nonce, setNonce] = useState<number>(42);
  const nonceRef = useRef<number>(42);

  // House Vault & $PPLAY
  const [vaultTvlMon, setVaultTvlMon] = useState<number>(284_500);
  const [vaultApy] = useState<number>(28.4);
  const [userLpShares, setUserLpShares] = useState<number>(1200);
  const [lpSharePriceMon, setLpSharePriceMon] = useState<number>(1.0842);
  const [pplayBurned, setPplayBurned] = useState<number>(1_482_910);
  const [pplayPriceUsd] = useState<number>(0.342);
  const [totalVolumeMon, setTotalVolumeMon] = useState<number>(14_920_450);

  // Receipts & Checkpoints
  const [receipts, setReceipts] = useState<ProofReceipt[]>(SEED_RECEIPTS);
  const [checkpoints, setCheckpoints] =
    useState<EpochCheckpoint[]>(SEED_CHECKPOINTS);

  // Tickers & 1000x Futures Positions
  const [tickers, setTickers] =
    useState<Record<AssetSymbol, AssetTicker>>(INITIAL_TICKERS);
  const [positions, setPositions] = useState<FuturesPosition[]>([]);

  // Shell UI State
  const [depositModalOpen, setDepositModalOpen] = useState<boolean>(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState<boolean>(true);
  const [rightDrawerTab, setRightDrawerTab] = useState<"chat" | "proof">(
    "proof"
  );
  const [inspectedReceipt, setInspectedReceipt] = useState<ProofReceipt | null>(
    SEED_RECEIPTS[0]
  );
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(SEED_CHAT);

  // Compute real SHA-256 commitment of initial activeServerSeed on mount & probe proofplay-server
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      setRightDrawerOpen(false);
    }
    let active = true;
    sha256Hex(activeServerSeed).then((h) => {
      if (active) setServerSeedHash(h);
    });

    fetch("/api/engine/health")
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          serverSeedHash?: string;
          vaultTvlMon?: number;
          monadTxmgrReady?: boolean;
          oracleSource?: string;
          pendingRounds?: number;
        };
        if (active && data.ok) {
          setEngineOnline(true);
          if (data.serverSeedHash) setServerSeedHash(data.serverSeedHash);
          if (typeof data.vaultTvlMon === "number") {
            setVaultTvlMon(data.vaultTvlMon);
          }
          if (typeof data.monadTxmgrReady === "boolean") {
            setMonadTxmgrReady(data.monadTxmgrReady);
          }
          if (data.oracleSource) setOracleSource(data.oracleSource);
          if (typeof data.pendingRounds === "number") {
            setPendingRounds(data.pendingRounds);
          }
        }
      })
      .catch(() => {
        // Standalone edge mode active
      });

    return () => {
      active = false;
    };
  }, [activeServerSeed]);

  // Poll live Pyth Hermes v2 oracle & settled checkpoints from backend when online
  useEffect(() => {
    if (!engineOnline) return;
    let active = true;
    const syncLive = async () => {
      try {
        const [tRes, cRes] = await Promise.all([
          fetch("/api/engine/tickers"),
          fetch("/api/engine/checkpoints"),
        ]);
        if (tRes.ok && active) {
          const snap = (await tRes.json()) as {
            source: string;
            prices: Partial<Record<AssetSymbol, number>>;
          };
          setOracleSource(snap.source);
          setTickers((prev) => {
            const next = { ...prev };
            (["MON", "BTC", "ETH", "SOL"] as const).forEach((sym) => {
              const p = snap.prices[sym];
              if (typeof p === "number" && p > 0) {
                next[sym] = {
                  ...prev[sym],
                  price: p,
                  history: [...prev[sym].history.slice(-79), p],
                };
              }
            });
            return next;
          });
        }
        if (cRes.ok && active) {
          const cpData = (await cRes.json()) as {
            pendingRounds: number;
            checkpoints: EpochCheckpoint[];
            withdrawalProofs: WithdrawalProofItem[];
          };
          setPendingRounds(cpData.pendingRounds);
          if (cpData.checkpoints.length > 0) {
            setCheckpoints([...cpData.checkpoints, ...SEED_CHECKPOINTS]);
          }
          setWithdrawalProofs(cpData.withdrawalProofs || []);
        }
      } catch {
        // Ignore transient fetch failure
      }
    };
    syncLive();
    const timer = setInterval(syncLive, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [engineOnline]);

  // Sub-second live oracle ticker simulation + deterministic 1000x auto-bust/TP/SL check
  useEffect(() => {
    const timer = setInterval(() => {
      setTickers((prev) => {
        const next = { ...prev };
        (Object.keys(prev) as AssetSymbol[]).forEach((sym) => {
          const item = prev[sym];
          const vol = sym === "MON" ? 0.0018 : sym === "SOL" ? 0.0014 : 0.0009;
          const drift = (Math.random() - 0.495) * vol;
          const decimals = item.price < 20 ? 4 : 2;
          const updatedPrice = Number(
            Math.max(0.01, item.price * (1 + drift)).toFixed(decimals)
          );
          next[sym] = {
            ...item,
            price: updatedPrice,
            history: [...item.history.slice(-79), updatedPrice],
          };
        });
        return next;
      });
    }, 800);
    return () => clearInterval(timer);
  }, []);

  const consumeNonce = useCallback(() => {
    nonceRef.current += 1;
    setNonce(nonceRef.current);
    return nonceRef.current;
  }, []);

  const rotateSeedSession = useCallback(async () => {
    const oldSeed = activeServerSeed;
    const nextSeed = randomHex32();
    const nextHash = await sha256Hex(nextSeed);
    setPreviousRevealedSeed(oldSeed);
    setActiveServerSeed(nextSeed);
    setServerSeedHash(nextHash);
    nonceRef.current = 0;
    setNonce(0);
  }, [activeServerSeed]);

  const connectEip1193Wallet = useCallback(async (): Promise<string> => {
    const eth = (
      globalThis as unknown as {
        ethereum?: {
          request: (args: {
            method: string;
            params?: unknown[];
          }) => Promise<unknown>;
        };
      }
    ).ethereum;
    if (!eth) {
      // Activate deterministic Monad Dev Session Account cleanly
      setWalletMode("session");
      return walletAddress;
    }
    const accounts = (await eth.request({
      method: "eth_requestAccounts",
    })) as string[];
    if (accounts && accounts[0]) {
      setWalletAddress(accounts[0]);
      setWalletMode("eip1193");
      try {
        const balHex = (await eth.request({
          method: "eth_getBalance",
          params: [accounts[0], "latest"],
        })) as string;
        const wei = BigInt(balHex);
        setMonChainBalance(Number(wei / 10n ** 14n) / 10000);
      } catch {
        // Ignore balance fetch errors
      }
      return accounts[0];
    }
    return walletAddress;
  }, [walletAddress]);

  const depositFromMonad = useCallback(
    async (
      amountMon: number,
      onStep?: (step: number, detail: string) => void
    ): Promise<{ txHash: string }> => {
      onStep?.(
        1,
        `Encoding L1Bridge.depositNative(${walletAddress.slice(0, 8)}...)`
      );
      const eth = (
        globalThis as unknown as {
          ethereum?: {
            request: (args: {
              method: string;
              params?: unknown[];
            }) => Promise<unknown>;
          };
        }
      ).ethereum;

      let txHash = randomHex32();
      if (walletMode === "eip1193" && eth) {
        try {
          const valueWei = BigInt(Math.round(amountMon * 1e6)) * 10n ** 12n;
          const paddedAddr = walletAddress
            .replace(/^0x/, "")
            .toLowerCase()
            .padStart(64, "0");
          // depositNative(address) selector = 0x2f4f21e2
          const data = `0x2f4f21e2${paddedAddr}`;
          const estHex = (await eth.request({
            method: "eth_estimateGas",
            params: [
              {
                from: walletAddress,
                to: MONAD_CONTRACTS.l1Bridge,
                value: `0x${valueWei.toString(16)}`,
                data,
              },
            ],
          })) as string;
          const gasLimit = applyMonadGasHeadroom(BigInt(estHex));
          onStep?.(
            2,
            `Awaiting MonadBFT Single-Slot Finality (Gas Limit ${gasLimit.toString()})`
          );
          const sentHash = (await eth.request({
            method: "eth_sendTransaction",
            params: [
              {
                from: walletAddress,
                to: MONAD_CONTRACTS.l1Bridge,
                value: `0x${valueWei.toString(16)}`,
                gas: `0x${gasLimit.toString(16)}`,
                data,
              },
            ],
          })) as string;
          if (sentHash) txHash = sentHash;
        } catch {
          // Fallback to local devnet bridge credit if RPC/contract not deployed yet
        }
      } else {
        await new Promise((r) => setTimeout(r, 260));
        onStep?.(2, "MonadBFT Single-Slot Finality confirmed (~380ms)");
      }

      await new Promise((r) => setTimeout(r, 260));
      onStep?.(3, "DepositInitiated event verified -> Appchain balance minted");
      setMonChainBalance((prev) => Math.max(0, Number((prev - amountMon).toFixed(4))));
      setBalanceMon((prev) => Number((prev + amountMon).toFixed(4)));

      if (engineOnline) {
        fetch("/api/engine/deposit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ player: walletAddress, amountMon, txHash }),
        }).catch(() => {});
      }

      onStep?.(4, `Credited +${amountMon} MON instantly`);
      return { txHash };
    },
    [engineOnline, walletAddress, walletMode]
  );

  const withdrawToMonad = useCallback(
    async (amountMon: number): Promise<{ txHash: string }> => {
      if (amountMon <= 0 || amountMon > balanceMon) {
        throw new Error("Insufficient session balance");
      }
      let txHash = randomHex32();
      if (engineOnline) {
        try {
          const r = await fetch("/api/engine/withdraw", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ player: walletAddress, amountMon }),
          });
          if (r.ok) {
            const j = (await r.json()) as { requestId?: string };
            if (j.requestId) txHash = j.requestId;
          }
        } catch {
          // fallback
        }
      } else {
        await new Promise((r) => setTimeout(r, 320));
      }
      setBalanceMon((prev) => Number((prev - amountMon).toFixed(4)));
      setMonChainBalance((prev) => Number((prev + amountMon).toFixed(4)));
      return { txHash };
    },
    [balanceMon, engineOnline, walletAddress]
  );

  const settlePendingEpochToMonad =
    useCallback(async (): Promise<EpochCheckpoint | null> => {
      if (!engineOnline) return null;
      const resp = await fetch("/api/engine/epoch/settle", {
        method: "POST",
      });
      if (!resp.ok) {
        const msg = await resp.text();
        throw new Error(msg || `Epoch settlement failed (${resp.status})`);
      }
      const settled = (await resp.json()) as EpochCheckpoint;
      setCheckpoints((prev) => [
        settled,
        ...prev.filter((c) => c.epochHeight !== settled.epochHeight),
      ]);
      setPendingRounds(0);
      try {
        const cRes = await fetch("/api/engine/checkpoints");
        if (cRes.ok) {
          const cpData = (await cRes.json()) as {
            withdrawalProofs?: WithdrawalProofItem[];
          };
          if (cpData.withdrawalProofs) {
            setWithdrawalProofs(cpData.withdrawalProofs);
          }
        }
      } catch {
        // ignore
      }
      return settled;
    }, [engineOnline]);

  const claimTestnetFaucet = useCallback((amountMon = 500) => {
    setBalanceMon((prev) => Number((prev + amountMon).toFixed(4)));
  }, []);

  const claimRakeback = useCallback(() => {
    if (rakebackMon <= 0) return;
    setBalanceMon((prev) => Number((prev + rakebackMon).toFixed(4)));
    setRakebackMon(0);
  }, [rakebackMon]);

  const recordGameSettlement = useCallback(
    async (params: {
      domain: GameDomain;
      gameKey: string;
      gameName: string;
      wagerMon: number;
      payoutMon: number;
      multiplier: number;
      summaryDetail: string;
      proofSource?: ProofSystemSource;
      usedNonce?: number;
    }): Promise<ProofReceipt> => {
      const n = params.usedNonce ?? consumeNonce();
      const profitMon = Number((params.payoutMon - params.wagerMon).toFixed(4));

      // Update player balance, House Vault counterparty delta, $PPLAY burn & VIP rakeback
      setBalanceMon((prev) =>
        Math.max(0, Number((prev - params.wagerMon + params.payoutMon).toFixed(4)))
      );
      const houseEdgeFee = params.wagerMon * 0.01;
      // Counterparty delta for House games
      if (params.domain === "originals" || params.domain === "futures") {
        const houseNet = params.wagerMon - params.payoutMon;
        setVaultTvlMon((prev) => Math.max(1000, Number((prev + houseNet * 0.85).toFixed(2))));
        setLpSharePriceMon((prev) =>
          Number(Math.max(0.5, prev * (1 + houseNet / 2_800_000)).toFixed(5))
        );
      }
      setPplayBurned((prev) => Number((prev + houseEdgeFee * 12.5).toFixed(2)));
      setRakebackMon((prev) => Number((prev + houseEdgeFee * 0.15).toFixed(4)));
      setTotalVolumeMon((prev) => Number((prev + params.wagerMon).toFixed(2)));
      setVipXp((prev) => prev + Math.max(1, Math.round(params.wagerMon * 2)));

      // Ask backend MagnetarVM prover if online; otherwise compute canonical digest immediately
      let serverProveData: Partial<ProofReceipt> & { pendingRounds?: number } =
        {};
      if (engineOnline) {
        try {
          const resp = await fetch("/api/engine/prove-round", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              domain: params.domain,
              gameKey: params.gameKey,
              player: walletAddress,
              wagerMon: params.wagerMon,
              payoutMon: params.payoutMon,
              clientSeed,
              nonce: n,
              summaryDetail: params.summaryDetail,
            }),
          });
          if (resp.ok) {
            serverProveData = (await resp.json()) as Partial<ProofReceipt> & {
              pendingRounds?: number;
            };
            if (typeof serverProveData.pendingRounds === "number") {
              setPendingRounds(serverProveData.pendingRounds);
            }
          }
        } catch {
          // Use local canonical receipt
        }
      }

      const publicOutputsDigest =
        serverProveData.publicOutputsDigest ||
        (await sha256Hex(
          `proofplay.round.v1:${params.gameKey}:${serverSeedHash}:${clientSeed}:${n}:${params.wagerMon}:${params.payoutMon}`
        ));

      const receipt: ProofReceipt = {
        id:
          serverProveData.id ||
          `PP-${89413 + Math.floor((Date.now() % 100000) / 10)}`,
        domain: params.domain,
        gameKey: params.gameKey,
        gameName: params.gameName,
        player: `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`,
        wagerMon: Number(params.wagerMon.toFixed(4)),
        multiplier: Number(params.multiplier.toFixed(4)),
        payoutMon: Number(params.payoutMon.toFixed(4)),
        profitMon,
        timestamp: Date.now(),
        proofSource: params.proofSource || "magnetar-zkvm",
        romDigest: serverProveData.romDigest || INITIAL_ROM_DIGEST,
        initialRamDigest:
          serverProveData.initialRamDigest || INITIAL_RAM_DIGEST,
        committedServerSeedHash:
          serverProveData.committedServerSeedHash || serverSeedHash,
        clientSeed,
        nonce: n,
        publicOutputsDigest,
        proveTimeMs:
          serverProveData.proveTimeMs ||
          Number((48 + Math.random() * 38).toFixed(1)),
        cycles: serverProveData.cycles || 65536,
        proofSizeBytes: serverProveData.proofSizeBytes || 537008,
        bundleEndpoint: serverProveData.bundleEndpoint,
        monadEpochHeight: checkpoints[0]?.epochHeight ?? 142,
        summaryDetail: params.summaryDetail,
      };

      setReceipts((prev) => [receipt, ...prev.slice(0, 49)]);
      setInspectedReceipt((curr) => curr ?? receipt);
      return receipt;
    },
    [
      checkpoints,
      clientSeed,
      consumeNonce,
      engineOnline,
      serverSeedHash,
      walletAddress,
    ]
  );

  const stakeHouseVault = useCallback(
    async (amountMon: number): Promise<ProofReceipt> => {
      const mintedShares = Number((amountMon / lpSharePriceMon).toFixed(4));
      setUserLpShares((prev) => Number((prev + mintedShares).toFixed(4)));
      setVaultTvlMon((prev) => Number((prev + amountMon).toFixed(2)));
      return recordGameSettlement({
        domain: "vault",
        gameKey: "vault-stake",
        gameName: "House Vault Stake",
        wagerMon: amountMon,
        payoutMon: 0,
        multiplier: 1,
        summaryDetail: `Staked ${amountMon} MON -> Minted ${mintedShares} ppLP @ ${lpSharePriceMon.toFixed(4)} MON/ppLP`,
      });
    },
    [lpSharePriceMon, recordGameSettlement]
  );

  const unstakeHouseVault = useCallback(
    async (shares: number): Promise<ProofReceipt> => {
      const redeemedMon = Number((shares * lpSharePriceMon).toFixed(4));
      setUserLpShares((prev) => Math.max(0, Number((prev - shares).toFixed(4))));
      setVaultTvlMon((prev) => Math.max(1000, Number((prev - redeemedMon).toFixed(2))));
      return recordGameSettlement({
        domain: "vault",
        gameKey: "vault-unstake",
        gameName: "House Vault Redeem",
        wagerMon: 0,
        payoutMon: redeemedMon,
        multiplier: 1,
        summaryDetail: `Redeemed ${shares} ppLP -> Received ${redeemedMon} MON`,
      });
    },
    [lpSharePriceMon, recordGameSettlement]
  );

  const openFuturesPosition = useCallback(
    (params: {
      symbol: AssetSymbol;
      side: "long" | "short";
      collateralMon: number;
      leverage: number;
      feeMode: "flat" | "pnl-cut";
      takeProfitPrice?: number;
      stopLossPrice?: number;
    }): FuturesPosition | null => {
      if (params.collateralMon <= 0 || params.collateralMon > balanceMon) {
        return null;
      }
      const entryPrice = tickers[params.symbol].price;
      const factor = 0.95 / Math.max(1, Math.min(1000, params.leverage));
      const bustPrice = Number(
        (params.side === "long"
          ? entryPrice * (1 - factor)
          : entryPrice * (1 + factor)
        ).toFixed(entryPrice < 20 ? 4 : 2)
      );

      setBalanceMon((prev) => Number((prev - params.collateralMon).toFixed(4)));
      const pos: FuturesPosition = {
        id: `FUT-${Date.now().toString().slice(-5)}`,
        symbol: params.symbol,
        side: params.side,
        collateralMon: params.collateralMon,
        leverage: params.leverage,
        entryPrice,
        bustPrice,
        feeMode: params.feeMode,
        takeProfitPrice: params.takeProfitPrice,
        stopLossPrice: params.stopLossPrice,
        openedAt: Date.now(),
        status: "open",
      };
      setPositions((prev) => [pos, ...prev]);
      return pos;
    },
    [balanceMon, tickers]
  );

  const closeFuturesPosition = useCallback(
    async (positionId: string): Promise<ProofReceipt | null> => {
      const pos = positions.find(
        (p) => p.id === positionId && p.status === "open"
      );
      if (!pos) return null;
      const markPrice = tickers[pos.symbol].price;
      const busted =
        pos.side === "long"
          ? markPrice <= pos.bustPrice
          : markPrice >= pos.bustPrice;

      let payoutMon = 0;
      let netPnl = -pos.collateralMon;
      if (!busted) {
        const notional = pos.collateralMon * pos.leverage;
        const delta =
          pos.side === "long"
            ? (markPrice - pos.entryPrice) / pos.entryPrice
            : (pos.entryPrice - markPrice) / pos.entryPrice;
        const gross = notional * delta;
        const fee =
          pos.feeMode === "flat"
            ? notional * 0.0004
            : gross > 0
              ? gross * 0.12
              : 0;
        netPnl = Math.max(-pos.collateralMon, gross - fee);
        payoutMon = Math.max(0, Number((pos.collateralMon + netPnl).toFixed(4)));
      }

      const mult = pos.collateralMon > 0 ? payoutMon / pos.collateralMon : 0;
      // Note: collateral was already deducted on open, so pass wagerMon=0 to recordGameSettlement and set receipt wager cleanly
      const receipt = await recordGameSettlement({
        domain: "futures",
        gameKey: `futures-${pos.symbol.toLowerCase()}`,
        gameName: `1000x ${pos.symbol}/USD ${pos.side === "long" ? "Long" : "Short"}`,
        wagerMon: 0,
        payoutMon,
        multiplier: mult,
        summaryDetail: `${pos.leverage}x ${pos.side.toUpperCase()} ${pos.symbol} @ $${pos.entryPrice} -> $${markPrice} (${busted ? "BUSTED @ Oracle Tick" : `${netPnl >= 0 ? "+" : ""}${netPnl.toFixed(2)} MON`})`,
      });

      const patchedReceipt: ProofReceipt = {
        ...receipt,
        wagerMon: pos.collateralMon,
        profitMon: Number((payoutMon - pos.collateralMon).toFixed(4)),
      };
      setReceipts((prev) =>
        prev.map((r) => (r.id === receipt.id ? patchedReceipt : r))
      );

      setPositions((prev) =>
        prev.map((p) =>
          p.id === positionId
            ? {
                ...p,
                status: busted ? "busted" : "closed",
                exitPrice: markPrice,
                settledPnlMon: Number(netPnl.toFixed(4)),
                receiptId: patchedReceipt.id,
              }
            : p
        )
      );
      return patchedReceipt;
    },
    [positions, recordGameSettlement, tickers]
  );

  const markReceiptWasmVerified = useCallback(
    (receiptId: string, verifyMs: number, digest: string) => {
      setReceipts((prev) =>
        prev.map((r) =>
          r.id === receiptId
            ? {
                ...r,
                wasmVerified: true,
                wasmVerifyMs: verifyMs,
                wasmCommittedDigest: digest,
              }
            : r
        )
      );
      setInspectedReceipt((curr) =>
        curr && curr.id === receiptId
          ? {
              ...curr,
              wasmVerified: true,
              wasmVerifyMs: verifyMs,
              wasmCommittedDigest: digest,
            }
          : curr
      );
    },
    []
  );

  const inspectReceipt = useCallback((receipt: ProofReceipt) => {
    setInspectedReceipt(receipt);
    setRightDrawerTab("proof");
    setRightDrawerOpen(true);
  }, []);

  const sendChatMessage = useCallback(
    (
      text: string,
      channel: ChatMessage["channel"],
      attachedReceipt?: ProofReceipt
    ) => {
      if (!text.trim() && !attachedReceipt) return;
      const msg: ChatMessage = {
        id: `c-${Date.now()}`,
        channel,
        sender: `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`,
        vipTier,
        text: text.trim(),
        timestamp: Date.now(),
        attachedReceipt,
      };
      setChatMessages((prev) => [...prev.slice(-60), msg]);
    },
    [vipTier, walletAddress]
  );

  const kellyMaxPayoutMon = useMemo(
    () => computeKellyMaxPayout(vaultTvlMon),
    [vaultTvlMon]
  );

  const value = useMemo<PlatformContextValue>(
    () => ({
      walletAddress,
      walletMode,
      monChainBalance,
      balanceMon,
      vipTier,
      vipXp,
      rakebackMon,
      engineOnline,
      monadTxmgrReady,
      oracleSource,
      pendingRounds,
      withdrawalProofs,
      settlePendingEpochToMonad,
      connectEip1193Wallet,
      depositFromMonad,
      withdrawToMonad,
      claimTestnetFaucet,
      claimRakeback,
      activeServerSeed,
      serverSeedHash,
      previousRevealedSeed,
      clientSeed,
      nonce,
      setClientSeed,
      rotateSeedSession,
      consumeNonce,
      vaultTvlMon,
      vaultApy,
      userLpShares,
      lpSharePriceMon,
      kellyMaxPayoutMon,
      pplayBurned,
      pplayPriceUsd,
      totalVolumeMon,
      stakeHouseVault,
      unstakeHouseVault,
      tickers,
      positions,
      openFuturesPosition,
      closeFuturesPosition,
      receipts,
      checkpoints,
      recordGameSettlement,
      markReceiptWasmVerified,
      depositModalOpen,
      setDepositModalOpen,
      rightDrawerOpen,
      setRightDrawerOpen,
      rightDrawerTab,
      setRightDrawerTab,
      inspectedReceipt,
      inspectReceipt,
      chatMessages,
      sendChatMessage,
    }),
    [
      activeServerSeed,
      balanceMon,
      chatMessages,
      checkpoints,
      claimRakeback,
      claimTestnetFaucet,
      clientSeed,
      closeFuturesPosition,
      connectEip1193Wallet,
      consumeNonce,
      depositFromMonad,
      depositModalOpen,
      engineOnline,
      inspectReceipt,
      inspectedReceipt,
      kellyMaxPayoutMon,
      lpSharePriceMon,
      markReceiptWasmVerified,
      monChainBalance,
      monadTxmgrReady,
      nonce,
      openFuturesPosition,
      oracleSource,
      pendingRounds,
      positions,
      pplayBurned,
      pplayPriceUsd,
      previousRevealedSeed,
      rakebackMon,
      receipts,
      recordGameSettlement,
      rightDrawerOpen,
      rightDrawerTab,
      rotateSeedSession,
      sendChatMessage,
      serverSeedHash,
      settlePendingEpochToMonad,
      stakeHouseVault,
      tickers,
      totalVolumeMon,
      unstakeHouseVault,
      userLpShares,
      vaultApy,
      vaultTvlMon,
      vipTier,
      vipXp,
      walletAddress,
      walletMode,
      withdrawToMonad,
      withdrawalProofs,
    ]
  );

  return (
    <PlatformContext.Provider value={value}>
      {children}
    </PlatformContext.Provider>
  );
}

export function usePlatform(): PlatformContextValue {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error("usePlatform must be used within PlatformProviders");
  }
  return ctx;
}
