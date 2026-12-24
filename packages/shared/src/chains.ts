import { defineChain } from "viem";
import type { Chain, Hash } from "viem";

const nativeCurrency = { name: "Ether", symbol: "ETH", decimals: 18 } as const;

export const anvil = defineChain({
  id: 31337,
  name: "Anvil",
  nativeCurrency,
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
  testnet: true,
});

export const baseSepolia = defineChain({
  id: 84532,
  name: "Base Sepolia",
  nativeCurrency,
  rpcUrls: { default: { http: ["https://sepolia.base.org"] } },
  blockExplorers: { default: { name: "BaseScan", url: "https://sepolia.basescan.org" } },
  testnet: true,
});

export const supportedChains = [anvil, baseSepolia] as const;
export type ChainId = (typeof supportedChains)[number]["id"];

export function explorerTransactionUrl(chainId: ChainId, hash: Hash) {
  const chain: Chain | undefined = supportedChains.find((item) => item.id === chainId);
  const explorer = chain?.blockExplorers?.default;
  return explorer ? `${explorer.url}/tx/${hash}` : undefined;
}
