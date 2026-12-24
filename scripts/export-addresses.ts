import { getAddress, isAddress } from "viem";
import type { Deployment } from "../packages/shared/src/addresses";

const requestedChain = process.argv[2] ?? "31337";
if (requestedChain !== "31337" && requestedChain !== "84532") {
  throw new Error("Use chain ID 31337 (Anvil) or 84532 (Base Sepolia).");
}
const source = new URL(`../packages/contracts/broadcast/Deploy.s.sol/${requestedChain}/run-latest.json`, import.meta.url);
const record: unknown = await Bun.file(source).json();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

if (!isRecord(record) || String(record.chain) !== requestedChain ||
    !Array.isArray(record.transactions) || !Array.isArray(record.receipts)) {
  throw new Error(`Expected a Foundry broadcast for chain ${requestedChain}.`);
}
const transactions: unknown[] = record.transactions;
const receipts: unknown[] = record.receipts;

function deployed(name: string) {
  const transaction = transactions.find((value) => isRecord(value) && value.contractName === name);
  if (!isRecord(transaction) || typeof transaction.contractAddress !== "string" ||
      !isAddress(transaction.contractAddress) || typeof transaction.hash !== "string") {
    throw new Error(`Missing deployment transaction for ${name}.`);
  }

  const receipt = receipts.find((value) => isRecord(value) && value.transactionHash === transaction.hash);
  if (!isRecord(receipt) || receipt.status !== "0x1" || typeof receipt.blockNumber !== "string") {
    throw new Error(`Missing successful deployment receipt for ${name}.`);
  }

  return { address: getAddress(transaction.contractAddress), block: BigInt(receipt.blockNumber), args: transaction.arguments };
}

const factory = deployed("ArynXFactory");
const router = deployed("ArynXRouter");
const weth: unknown = Array.isArray(router.args) ? router.args[1] : undefined;
if (typeof weth !== "string" || !isAddress(weth)) throw new Error("The router deployment has no wrapped ETH address.");
const entry: Deployment = {
  chainId: requestedChain === "31337" ? 31337 : 84532,
  faucet: deployed("TestFaucet").address,
  weth: getAddress(weth),
  factory: factory.address,
  router: router.address,
  factoryBlock: factory.block,
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ [entry.chainId]: { ...entry, factoryBlock: entry.factoryBlock.toString() } }, null, 2));
} else {
  const faucetName = entry.chainId === 31337
    ? "NEXT_PUBLIC_ANVIL_FAUCET_ADDRESS"
    : "NEXT_PUBLIC_BASE_SEPOLIA_FAUCET_ADDRESS";
  console.log([
    `NEXT_PUBLIC_CHAIN_ID=${entry.chainId}`,
    `${faucetName}=${entry.faucet}`,
    `NEXT_PUBLIC_FACTORY_ADDRESS=${entry.factory}`,
    `NEXT_PUBLIC_ROUTER_ADDRESS=${entry.router}`,
    `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=${entry.factoryBlock}`,
  ].join("\n"));
}
