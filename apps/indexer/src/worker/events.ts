import { ArynXFactoryAbi, ArynXPairAbi, CLFactoryAbi, CLPoolAbi, CLPositionManagerAbi } from "@arynx/shared/abis";
import type { blocks, chainEvents } from "@arynx/db/schema";
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, erc20Abi, isAddress } from "viem";
import type { Address, Hash } from "viem";
import { z } from "zod";
import type { ChainClient, IndexerConfig } from "../config";

const address = z.custom<Address>((value) => typeof value === "string" && isAddress(value));
const raw = z.string().regex(/^\d+$/);
const signed = z.string().regex(/^-?\d+$/);
const tick = z.number().int();
const clLiquidity = { owner: address, txSender: address, lower: tick, upper: tick, liquidity: raw, amount0: raw, amount1: raw };
const nftLiquidity = { tokenId: raw, liquidity: raw, amount0: raw, amount1: raw };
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
  z.object({ kind: z.literal("cl_pool"), token0: address, token1: address, meta0: token.nullable(), meta1: token.nullable(), fee: tick, tickSpacing: tick }),
  z.object({ kind: z.literal("cl_init"), price: raw, tick }),
  z.object({ kind: z.literal("cl_swap"), sender: address, to: address, txSender: address, amount0: signed, amount1: signed,
    price: raw, liquidity: raw, tick, feeAmount: raw }),
  z.object({ kind: z.literal("cl_mint"), ...clLiquidity }),
  z.object({ kind: z.literal("cl_burn"), ...clLiquidity }),
  z.object({ kind: z.literal("cl_collect"), owner: address, to: address, txSender: address, lower: tick, upper: tick, amount0: raw, amount1: raw }),
  z.object({ kind: z.literal("nft_mint"), ...nftLiquidity, owner: address, pool: address, lower: tick, upper: tick }),
  z.object({ kind: z.literal("nft_increase"), ...nftLiquidity }),
  z.object({ kind: z.literal("nft_decrease"), ...nftLiquidity }),
  z.object({ kind: z.literal("nft_collect"), tokenId: raw, amount0: raw, amount1: raw }),
  z.object({ kind: z.literal("nft_transfer"), tokenId: raw, to: address }),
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
  knownCLPairs: Address[] = [],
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


  const { CL_FACTORY_ADDRESS: clFactory, CL_POSITION_MANAGER_ADDRESS: manager, CL_DEPLOY_BLOCK: clStart } = config;
  if (clFactory && manager && clStart !== undefined && to >= clStart) {
    const start = from > clStart ? from : clStart;
    const clPools = new Set(knownCLPairs);
    const creations = await rangeLogs(start, to, (fromBlock, toBlock) => client.getContractEvents({
      address: clFactory, abi: CLFactoryAbi, eventName: "PoolCreated", fromBlock, toBlock, strict: true,
    }));
    for (const log of creations) {
      const token0 = lowerAddress(log.args.token0);
      const token1 = lowerAddress(log.args.token1);
      const [meta0, meta1] = await Promise.all([loadToken(token0, log.blockNumber), loadToken(token1, log.blockNumber)]);
      const pool = lowerAddress(log.args.pool);
      clPools.add(pool);
      append(log, pool, { kind: "cl_pool", token0, token1, meta0, meta1, fee: log.args.fee, tickSpacing: log.args.tickSpacing });
    }
    const clAddresses = [...clPools];
    for (let offset = 0; offset < clAddresses.length; offset += 80) {
      const logs = await rangeLogs(start, to, (fromBlock, toBlock) => client.getContractEvents({
        address: clAddresses.slice(offset, offset + 80), abi: CLPoolAbi, fromBlock, toBlock, strict: true,
      }));
      for (const log of logs) {
        switch (log.eventName) {
          case "Initialize":
            append(log, log.address, { kind: "cl_init", price: log.args.sqrtPriceX96.toString(), tick: log.args.tick });
            break;
          case "Mint":
          case "Burn":
            append(log, log.address, { kind: log.eventName === "Mint" ? "cl_mint" : "cl_burn", owner: lowerAddress(log.args.owner),
              txSender: await transactionSender(log.transactionHash), lower: log.args.lower, upper: log.args.upper,
              liquidity: log.args.liquidity.toString(), amount0: log.args.amount0.toString(), amount1: log.args.amount1.toString(),
            });
            break;
          case "Collect":
            append(log, log.address, { kind: "cl_collect", owner: lowerAddress(log.args.owner), to: lowerAddress(log.args.to),
              txSender: await transactionSender(log.transactionHash), lower: log.args.lower, upper: log.args.upper,
              amount0: log.args.amount0.toString(), amount1: log.args.amount1.toString(),
            });
            break;
          case "Swap":
            append(log, log.address, { kind: "cl_swap", sender: lowerAddress(log.args.sender), to: lowerAddress(log.args.to),
              txSender: await transactionSender(log.transactionHash),
              amount0: log.args.amount0.toString(), amount1: log.args.amount1.toString(),
              price: log.args.sqrtPriceX96.toString(), liquidity: log.args.liquidity.toString(), tick: log.args.tick,
              feeAmount: log.args.feeAmount.toString(),
            });
            break;
        }
      }
    }
    const nftLogs = await rangeLogs(start, to, (fromBlock, toBlock) => client.getContractEvents({
      address: manager, abi: CLPositionManagerAbi, fromBlock, toBlock, strict: true,
    }));
    for (const log of nftLogs) {
      switch (log.eventName) {
        case "PositionMinted":
          append(log, log.address, { kind: "nft_mint", tokenId: log.args.tokenId.toString(), owner: lowerAddress(log.args.owner),
            pool: lowerAddress(log.args.pool), lower: log.args.lower, upper: log.args.upper, liquidity: log.args.liquidity.toString(),
            amount0: log.args.amount0.toString(), amount1: log.args.amount1.toString(),
          });
          break;
        case "LiquidityIncreased":
        case "LiquidityDecreased":
          append(log, log.address, { kind: log.eventName === "LiquidityIncreased" ? "nft_increase" : "nft_decrease",
            tokenId: log.args.tokenId.toString(), liquidity: log.args.liquidity.toString(),
            amount0: log.args.amount0.toString(), amount1: log.args.amount1.toString(),
          });
          break;
        case "FeesCollected":
          append(log, log.address, { kind: "nft_collect", tokenId: log.args.tokenId.toString(),
            amount0: log.args.amount0.toString(), amount1: log.args.amount1.toString(),
          });
          break;
        case "Transfer":
          append(log, log.address, { kind: "nft_transfer", tokenId: log.args.tokenId.toString(), to: lowerAddress(log.args.to) });
          break;
      }
    }
  }

  events.sort((a, b) => a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1);
  return { headers, events };
}
