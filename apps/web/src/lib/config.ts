import { getAddress, isAddress, zeroAddress } from "viem";
import type { Address } from "viem";
import { anvil, baseSepolia } from "@arynx/shared/chains";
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

function parseContractAddress(value: string | undefined, label: string): Address | undefined {
  if (!value) return undefined;
  if (!isAddress(value) || value === zeroAddress) throw new Error(`Invalid ${label} address for chain ${chain.id}`);
  return getAddress(value);
}

export const faucetAddress = parseContractAddress(faucetAddresses[chain.id], "faucet");
export const factoryAddress = parseContractAddress(process.env.NEXT_PUBLIC_FACTORY_ADDRESS, "factory");
export const routerAddress = parseContractAddress(process.env.NEXT_PUBLIC_ROUTER_ADDRESS, "router");
export const factoryDeployBlock = BigInt(process.env.NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK || "0");

export const indexerUrl = process.env.NEXT_PUBLIC_INDEXER_URL?.trim().replace(/\/+$/, "") || undefined;
export const clFactoryAddress = parseContractAddress(process.env.NEXT_PUBLIC_CL_FACTORY_ADDRESS, "CL factory");
export const clManagerAddress = parseContractAddress(process.env.NEXT_PUBLIC_CL_POSITION_MANAGER_ADDRESS, "CL position manager");
