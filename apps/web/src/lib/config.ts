import { getAddress, isAddress, zeroAddress } from "viem";
import type { Address } from "viem";
import { anvil, baseSepolia } from "viem/chains";
import type { ChainId } from "@arynx/shared/chains";

const chainId = process.env.NEXT_PUBLIC_CHAIN_ID ?? "31337";
if (chainId !== "31337" && chainId !== "84532") {
  throw new Error("NEXT_PUBLIC_CHAIN_ID must be 31337 (Anvil) or 84532 (Base Sepolia)");
}

export const chain = chainId === "84532" ? baseSepolia : anvil;
export const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL?.trim() || undefined;
export const walletConnectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || undefined;

const faucetAddresses = {
  31337: process.env.NEXT_PUBLIC_ANVIL_FAUCET_ADDRESS,
  84532: process.env.NEXT_PUBLIC_BASE_SEPOLIA_FAUCET_ADDRESS,
} satisfies Record<ChainId, string | undefined>;

function parseFaucetAddress(value: string | undefined): Address | undefined {
  if (!value) return undefined;
  if (!isAddress(value) || value === zeroAddress) throw new Error(`Invalid faucet address for chain ${chain.id}`);
  return getAddress(value);
}

export const faucetAddress = parseFaucetAddress(faucetAddresses[chain.id]);
