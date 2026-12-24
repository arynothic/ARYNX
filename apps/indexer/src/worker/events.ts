import { ArynXFactoryAbi, ArynXPairAbi } from "@arynx/shared/abis";
import type { blocks, chainEvents } from "@arynx/db/schema";
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, erc20Abi, isAddress } from "viem";
import type { Address, Hash } from "viem";
import { z } from "zod";
import type { ChainClient, IndexerConfig } from "../config";

const address = z.custom<Address>((value) => typeof value === "string" && isAddress(value));
const raw = z.string().regex(/^\d+$/);
const token = z.object({ address, symbol: z.string(), name: z.string(), decimals: z.number().int().min(0).max(255) });
const liquidity = { sender: address, to: address, txSender: address, amount0: raw, amount1: raw };

export const payloadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pair"), token0: address, token1: address, meta0: token.nullable(), meta1: token.nullable() }),
  z.object({ kind: z.literal("sync"), reserve0: raw, reserve1: raw }),
  z.object({ kind: z.literal("transfer"), from: address, to: address, value: raw }),
  z.object({ kind: z.literal("swap"), sender: address, to: address, txSender: address,
    amount0In: raw, amount1In: raw, amount0Out: raw, amount1Out: raw }),
  z.object({ kind: z.literal("mint"), ...liquidity }),
  z.object({ kind: z.literal("burn"), ...liquidity }),
]);

export type EventPayload = z.infer<typeof payloadSchema>;
type TokenMeta = z.infer<typeof token>;
export type ChainEvent = typeof chainEvents.$inferInsert;
export type Header = typeof blocks.$inferSelect;

export const lowerAddress = (value: Address): Address => value.toLowerCase() as Address;

export async function sleep(ms: number, signal?: AbortSignal) {
  if (signal?.aborted) return;
  await new Promise<void>((resolve) => {
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

async function retryRpc<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (attempt >= 4 || !/429|502|503|504|timed? out|timeout|temporarily|too many requests|ECONNRESET/i.test(text)) throw error;
      await sleep(250 * 2 ** attempt);
    }
  }
}

async function rangeLogs<T>(from: bigint, to: bigint, read: (start: bigint, end: bigint) => Promise<T[]>): Promise<T[]> {
  try {
    return await retryRpc(() => read(from, to));
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (to <= from || !/limit|too large|too many results|maximum block range|response size|payload|query exceeds|-32005/i.test(text)) {
      throw error;
    }
    const middle = (from + to) / 2n;
    return [...await rangeLogs(from, middle, read), ...await rangeLogs(middle + 1n, to, read)];
  }
}

export async function getHeader(client: ChainClient, chainId: number, blockNumber: bigint): Promise<Header> {
  const block = await retryRpc(() => client.getBlock({ blockNumber }));
  if (!block.hash || block.number !== blockNumber) throw new Error("RPC returned an incomplete block header.");
  return { chainId, blockNumber, hash: block.hash, parentHash: block.parentHash, timestamp: block.timestamp };
}

async function getHeaders(client: ChainClient, chainId: number, from: bigint, to: bigint) {
  const headers: Header[] = [];
  for (let start = from; start <= to; start += 12n) {
    const batch: bigint[] = [];
    for (let block = start; block <= to && block < start + 12n; block++) batch.push(block);
    headers.push(...await Promise.all(batch.map((block) => getHeader(client, chainId, block))));
  }
  return headers;
}

async function tokenMetadata(client: ChainClient, address: Address, blockNumber: bigint): Promise<TokenMeta | null> {
  const parameters = { address, abi: erc20Abi, blockNumber } as const;
  try {
    const [name, symbol, decimals] = await Promise.all([
      retryRpc(() => client.readContract({ ...parameters, functionName: "name" })),
      retryRpc(() => client.readContract({ ...parameters, functionName: "symbol" })),
      retryRpc(() => client.readContract({ ...parameters, functionName: "decimals" })),
    ]);
    return { address, name: name.trim().slice(0, 256), symbol: symbol.trim().slice(0, 64), decimals };
  } catch (error) {
    if (error instanceof BaseError && error.walk((item) =>
      item instanceof ContractFunctionRevertedError || item instanceof ContractFunctionZeroDataError)) return null;
    throw error;
  }
}

export async function fetchBatch(
  client: ChainClient,
  config: IndexerConfig,
  knownPairs: Address[],
  from: bigint,
  to: bigint,
) {
  const [headers, factoryLogs] = await Promise.all([
    getHeaders(client, config.CHAIN_ID, from, to),
    rangeLogs(from, to, (fromBlock, toBlock) => client.getContractEvents({
      address: config.FACTORY_ADDRESS, abi: ArynXFactoryAbi, eventName: "PairCreated", fromBlock, toBlock, strict: true,
    })),
  ]);
  const headerByNumber = new Map(headers.map((header) => [header.blockNumber, header]));
  const events: ChainEvent[] = [];

  function append(
    log: { blockNumber: bigint; blockHash: Hash; transactionHash: Hash; logIndex: number; removed: boolean },
    address: Address,
    payload: EventPayload,
  ) {
    const header = headerByNumber.get(log.blockNumber);
    if (log.removed || !header || header.hash !== log.blockHash) throw new Error("Log changed while fetching a block batch.");
    events.push({
      chainId: config.CHAIN_ID, txHash: log.transactionHash, logIndex: log.logIndex, blockNumber: log.blockNumber,
      timestamp: header.timestamp, address: lowerAddress(address), kind: payload.kind, payload,
    });
  }

  const metadata = new Map<Address, Promise<TokenMeta | null>>();
  function loadToken(address: Address, blockNumber: bigint) {
    const existing = metadata.get(address);
    if (existing) return existing;
    const read = tokenMetadata(client, address, blockNumber);
    metadata.set(address, read);
    return read;
  }

  const pairs = new Set(knownPairs);
  for (const log of factoryLogs) {
    const token0 = lowerAddress(log.args.token0);
    const token1 = lowerAddress(log.args.token1);
    const [meta0, meta1] = await Promise.all([loadToken(token0, log.blockNumber), loadToken(token1, log.blockNumber)]);
    const pair = lowerAddress(log.args.pair);
    pairs.add(pair);
    append(log, pair, { kind: "pair", token0, token1, meta0, meta1 });
  }

  const addresses = [...pairs];
  const txSenders = new Map<Hash, Promise<Address>>();
  function transactionSender(hash: Hash) {
    const existing = txSenders.get(hash);
    if (existing) return existing;
    const read = retryRpc(() => client.getTransaction({ hash })).then((tx) => lowerAddress(tx.from));
    txSenders.set(hash, read);
    return read;
  }

  for (let start = 0; start < addresses.length; start += 80) {
    const page = addresses.slice(start, start + 80);
    const logs = await rangeLogs(from, to, (fromBlock, toBlock) => client.getContractEvents({
      address: page, abi: ArynXPairAbi, fromBlock, toBlock, strict: true,
    }));
    for (const log of logs) {
      switch (log.eventName) {
        case "Sync":
          append(log, log.address, {
            kind: "sync", reserve0: log.args.reserve0.toString(), reserve1: log.args.reserve1.toString(),
          });
          break;
        case "Transfer":
          append(log, log.address, {
            kind: "transfer", from: lowerAddress(log.args.from), to: lowerAddress(log.args.to), value: log.args.value.toString(),
          });
          break;
        case "Swap":
          append(log, log.address, {
            kind: "swap", sender: lowerAddress(log.args.sender), to: lowerAddress(log.args.to),
            txSender: await transactionSender(log.transactionHash),
            amount0In: log.args.amount0In.toString(), amount1In: log.args.amount1In.toString(),
            amount0Out: log.args.amount0Out.toString(), amount1Out: log.args.amount1Out.toString(),
          });
          break;
        case "Mint":
        case "Burn":
          append(log, log.address, {
            kind: log.eventName === "Mint" ? "mint" : "burn", sender: lowerAddress(log.args.sender),
            to: lowerAddress(log.args.to), txSender: await transactionSender(log.transactionHash),
            amount0: log.args.amount0.toString(), amount1: log.args.amount1.toString(),
          });
          break;
      }
    }
  }

  events.sort((a, b) => a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1);
  return { headers, events };
}
