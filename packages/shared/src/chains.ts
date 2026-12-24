import { anvil, baseSepolia } from "viem/chains";
import type { Chain, Hash } from "viem";

export const supportedChains = [anvil, baseSepolia] as const;
export type ChainId = (typeof supportedChains)[number]["id"];

export function explorerTransactionUrl(chainId: ChainId, hash: Hash) {
  const chain: Chain | undefined = supportedChains.find((item) => item.id === chainId);
  const explorer = chain?.blockExplorers?.default;
  return explorer ? `${explorer.url}/tx/${hash}` : undefined;
}
