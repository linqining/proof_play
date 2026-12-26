import { defineChain } from "viem";
import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";

export const monadTestnet = defineChain({
  id: 10143,
  name: "Monad Testnet",
  nativeCurrency: {
    decimals: 18,
    name: "Monad",
    symbol: "MON",
  },
  rpcUrls: {
    default: {
      http: [
        process.env.NEXT_PUBLIC_MONAD_RPC_URL || "https://testnet-rpc.monad.xyz",
      ],
    },
  },
  blockExplorers: {
    default: {
      name: "Monad Explorer",
      url: "https://testnet.monadexplorer.com",
    },
  },
  testnet: true,
});

export const monadMainnet = defineChain({
  id: 143,
  name: "Monad",
  nativeCurrency: {
    decimals: 18,
    name: "Monad",
    symbol: "MON",
  },
  rpcUrls: {
    default: {
      http: ["https://rpc.monad.xyz"],
    },
  },
});

export const wagmiConfig = createConfig({
  chains: [monadTestnet, monadMainnet],
  connectors: [injected()],
  transports: {
    [monadTestnet.id]: http(),
    [monadMainnet.id]: http(),
  },
  ssr: true,
});

export const MONAD_CONTRACTS = {
  l1Bridge: (process.env.NEXT_PUBLIC_MONAD_L1BRIDGE_ADDRESS ||
    "0x67d269191c92Caf3cD7723F116c85e6E9bf55933") as `0x${string}`,
  magnetarVerifier: (process.env.NEXT_PUBLIC_MONAD_VERIFIER_ADDRESS ||
    "0xc3e53F4d16Ae77Db1c982e75a937B9f60FE63690") as `0x${string}`,
  proofPlayInbox: (process.env.NEXT_PUBLIC_MONAD_INBOX_ADDRESS ||
    "0x84eA74d481Ee0A5332c457a4d796187F6Ba67fEB") as `0x${string}`,
  l1Outbox: (process.env.NEXT_PUBLIC_MONAD_OUTBOX_ADDRESS ||
    "0xE6E340D132b5f46d1e472DebcD681B2aBc16e57E") as `0x${string}`,
  houseVaultLp: (process.env.NEXT_PUBLIC_MONAD_VAULT_ADDRESS ||
    "0xa82fF9aFd8f496c3d6ac40E2a0F282E47488CFc9") as `0x${string}`,
  escapeHatch: (process.env.NEXT_PUBLIC_MONAD_ESCAPE_ADDRESS ||
    "0x9E545E3C0baAB3E08CdfD552C960A1050f373042") as `0x${string}`,
} as const;

export const L1_BRIDGE_ABI = [
  {
    type: "function",
    name: "depositNative",
    stateMutability: "payable",
    inputs: [{ name: "to", type: "address" }],
    outputs: [],
  },
  {
    type: "event",
    name: "DepositInitiated",
    inputs: [
      { indexed: true, name: "nonce", type: "uint256" },
      { indexed: true, name: "token", type: "address" },
      { indexed: true, name: "to", type: "address" },
      { indexed: false, name: "amount", type: "uint256" },
    ],
  },
] as const;

export const HOUSE_VAULT_ABI = [
  {
    type: "function",
    name: "depositNative",
    stateMutability: "payable",
    inputs: [{ name: "receiver", type: "address" }],
    outputs: [{ name: "shares", type: "uint256" }],
  },
  {
    type: "function",
    name: "redeem",
    stateMutability: "nonpayable",
    inputs: [
      { name: "shares", type: "uint256" },
      { name: "receiver", type: "address" },
    ],
    outputs: [{ name: "assets", type: "uint256" }],
  },
] as const;

export const PROOFPLAY_INBOX_CHALLENGE_ABI = [
  {
    type: "function",
    name: "operatorBond",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "reservedBond",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "slashedPenaltyPool",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "challengeWindowBlocks",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint64" }],
  },
  {
    type: "function",
    name: "challengeRomDigest",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "finalizeSlashedChallenge",
    stateMutability: "nonpayable",
    inputs: [{ name: "roundId", type: "bytes32" }],
    outputs: [],
  },
] as const;

/** Monad charges by gas_limit * gas_price rather than gas_used: apply tight 1.1x + 1 headroom */
export function applyMonadGasHeadroom(estimatedGas: bigint): bigint {
  return (estimatedGas * 11n) / 10n + 1n;
}
