import type { Database, DatabaseTransaction } from "@arynx/db";
import {
  arbitrageOpportunities, blocks, chainEvents, liquidityEvents, lpPositions, poolCandles, pools, poolSnapshots, poolTicks,
  protocolSnapshots, swaps, syncCursors, tokens,
} from "@arynx/db/schema";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { isAddress } from "viem";
import type { ChainClient, IndexerConfig } from "../config";
import { fetchBatch, getHeader, sleep } from "./events";
import type { ChainEvent, Header } from "./events";
import { projectEvents } from "./projection";

const STREAM = "v2";
type Cursor = typeof syncCursors.$inferSelect;

export interface Progress {
  chainHead: bigint;
  indexedBlock: bigint | null;
  lagBlocks: bigint | null;
}

export function cursorFor(config: IndexerConfig) {
  return and(eq(syncCursors.chainId, config.CHAIN_ID), eq(syncCursors.contractAddress, config.FACTORY_ADDRESS),
    eq(syncCursors.stream, STREAM));
}

async function cursor(db: Database | DatabaseTransaction, config: IndexerConfig) {
  const [row] = await db.select().from(syncCursors).where(cursorFor(config)).limit(1);
  return row;
}

function sameCursor(first?: Cursor, second?: Cursor) {
  return first?.lastBlock === second?.lastBlock && first?.lastBlockHash === second?.lastBlockHash;
}

async function writeCursor(tx: DatabaseTransaction, config: IndexerConfig, tip: Header) {
  const checkpoint = { lastBlock: tip.blockNumber, lastBlockHash: tip.hash };
  await tx.insert(syncCursors).values({
    chainId: config.CHAIN_ID, contractAddress: config.FACTORY_ADDRESS, stream: STREAM, ...checkpoint,
  }).onConflictDoUpdate({
    target: [syncCursors.chainId, syncCursors.contractAddress, syncCursors.stream],
    set: { ...checkpoint, updatedAt: sql`now()` },
  });
}

async function reproject(
  tx: DatabaseTransaction, config: IndexerConfig, ancestor?: Header,
) {
  const chainId = config.CHAIN_ID;
  await tx.delete(swaps).where(eq(swaps.chainId, chainId));
  await tx.delete(liquidityEvents).where(eq(liquidityEvents.chainId, chainId));
  await tx.delete(lpPositions).where(eq(lpPositions.chainId, chainId));
  await tx.delete(poolCandles).where(eq(poolCandles.chainId, chainId));
  await tx.delete(poolSnapshots).where(eq(poolSnapshots.chainId, chainId));
  await tx.delete(protocolSnapshots).where(eq(protocolSnapshots.chainId, chainId));
  await tx.delete(poolTicks).where(eq(poolTicks.chainId, chainId));
  await tx.delete(pools).where(eq(pools.chainId, chainId));
  await tx.delete(tokens).where(eq(tokens.chainId, chainId));

  if (ancestor) {
    const keep = await tx.select().from(chainEvents).where(eq(chainEvents.chainId, chainId))
      .orderBy(asc(chainEvents.blockNumber), asc(chainEvents.logIndex));
    await projectEvents(tx, chainId, config.USD_ANCHOR_ADDRESS, keep, ancestor);
    await writeCursor(tx, config, ancestor);
  } else {
    await tx.delete(syncCursors).where(cursorFor(config));
  }
}

async function commonAncestor(db: Database, client: ChainClient, config: IndexerConfig, last: Cursor, head: bigint) {
  for (let height = last.lastBlock < head ? last.lastBlock : head; height >= config.FACTORY_DEPLOY_BLOCK; height--) {
    const [recorded] = await db.select().from(blocks)
      .where(and(eq(blocks.chainId, config.CHAIN_ID), eq(blocks.blockNumber, height)));
    if (!recorded) continue;
    const canonical = await getHeader(client, config.CHAIN_ID, height);
    if (canonical.hash === recorded.hash) return recorded;
  }
}

async function rollback(db: Database, config: IndexerConfig, before: Cursor, ancestor?: Header) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${config.CHAIN_ID}::bigint)`);
    if (!sameCursor(before, await cursor(tx, config))) return false;
    await tx.delete(chainEvents).where(and(eq(chainEvents.chainId, config.CHAIN_ID),
      ancestor ? gt(chainEvents.blockNumber, ancestor.blockNumber) : undefined));
    await tx.delete(blocks).where(and(eq(blocks.chainId, config.CHAIN_ID),
      ancestor ? gt(blocks.blockNumber, ancestor.blockNumber) : undefined));
    await tx.delete(arbitrageOpportunities).where(and(eq(arbitrageOpportunities.chainId, config.CHAIN_ID),
      ancestor ? gt(arbitrageOpportunities.blockNumber, ancestor.blockNumber) : undefined));
    await reproject(tx, config, ancestor);
    return true;
  });
}

function verifySequence(headers: Header[], from: bigint, to: bigint, before?: Cursor) {
  let nextHeight = from;
  let previousHash = before?.lastBlockHash;
  for (const header of headers) {
    if (header.blockNumber !== nextHeight || (previousHash && header.parentHash !== previousHash)) {
      throw new Error("Block batch changed before indexing.");
    }
    previousHash = header.hash;
    nextHeight++;
  }
  const tip = headers.at(-1);
  if (!tip || tip.blockNumber !== to) throw new Error("Incomplete block batch.");
  return tip;
}

export async function commitBatch(
  db: Database, config: IndexerConfig, headers: Header[], events: ChainEvent[], tip: Header, before?: Cursor,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${config.CHAIN_ID}::bigint)`);
    const previous = await cursor(tx, config);
    if (!sameCursor(before, previous)) return false;
    if (headers[0]?.blockNumber !== (previous ? previous.lastBlock + 1n : config.FACTORY_DEPLOY_BLOCK)) return false;

    await tx.insert(blocks).values(headers).onConflictDoNothing();
    const inserted: (typeof chainEvents.$inferSelect)[] = [];
    for (let start = 0; start < events.length; start += 500) {
      inserted.push(...await tx.insert(chainEvents).values(events.slice(start, start + 500)).onConflictDoNothing().returning());
    }
    inserted.sort((a, b) => a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1);
    if (inserted.length) await projectEvents(tx, config.CHAIN_ID, config.USD_ANCHOR_ADDRESS, inserted, tip);
    await writeCursor(tx, config, tip);
    return true;
  });
}

export class Indexer {
  constructor(
    private readonly db: Database,
    private readonly client: ChainClient,
    private readonly config: IndexerConfig,
  ) {}

  async verifyDeployment() {
    const chainId = await this.client.getChainId();
    if (chainId !== this.config.CHAIN_ID) throw new Error(`RPC reported chain ${chainId} instead of ${this.config.CHAIN_ID}.`);
    const code = await this.client.getBytecode({ address: this.config.FACTORY_ADDRESS, blockNumber: this.config.FACTORY_DEPLOY_BLOCK });
    if (!code || code === "0x") throw new Error("Factory code is absent at the configured deployment block.");

    const deployments = await this.db.select({ address: syncCursors.contractAddress }).from(syncCursors)
      .where(and(eq(syncCursors.chainId, chainId), eq(syncCursors.stream, STREAM)));
    if (deployments.some((deployment) => deployment.address !== this.config.FACTORY_ADDRESS)) {
      throw new Error("This database already indexes another factory on the configured chain.");
    }
  }

  async status(): Promise<Progress> {
    const [chainHead, saved] = await Promise.all([this.client.getBlockNumber(), cursor(this.db, this.config)]);
    const indexedBlock = saved?.lastBlock ?? null;
    return { chainHead, indexedBlock, lagBlocks: indexedBlock === null ? null : chainHead > indexedBlock ? chainHead - indexedBlock : 0n };
  }

  async step() {
    const { db, client, config } = this;
    const [head, saved] = await Promise.all([client.getBlockNumber(), cursor(db, config)]);
    if (saved) {
      const canonical = saved.lastBlock <= head ? await getHeader(client, config.CHAIN_ID, saved.lastBlock) : undefined;
      if (canonical?.hash !== saved.lastBlockHash) {
        const ancestor = await commonAncestor(db, client, config, saved, head);
        if (await rollback(db, config, saved, ancestor)) {
          return { type: "reorg" as const, block: ancestor?.blockNumber ?? null, events: 0 };
        }
        return;
      }
    }

    const confirmed = head - config.CONFIRMATIONS;
    const from = saved ? saved.lastBlock + 1n : config.FACTORY_DEPLOY_BLOCK;
    if (from > confirmed) return;
    const limit = from + config.MAX_BLOCK_RANGE - 1n;
    const to = limit < confirmed ? limit : confirmed;
    const registered = await db.select({ address: pools.address, engine: pools.engine }).from(pools)
      .where(eq(pools.chainId, config.CHAIN_ID));
    const addresses = (engine: "v2" | "cl") => registered.filter((row) => row.engine === engine)
      .map((row) => row.address).filter((value) => isAddress(value));
    const { headers, events } = await fetchBatch(client, config, addresses("v2"), from, to, addresses("cl"));
    const tip = verifySequence(headers, from, to, saved);
    if ((await getHeader(client, config.CHAIN_ID, to)).hash !== tip.hash) throw new Error("Block changed before commit.");
    if (await commitBatch(db, config, headers, events, tip, saved)) {
      return { type: "batch" as const, block: to, events: events.length };
    }
  }

  async run(signal: AbortSignal, report: (update: NonNullable<Awaited<ReturnType<Indexer["step"]>>>) => void) {
    while (!signal.aborted) {
      try {
        const update = await this.step();
        if (update) {
          report(update);
          continue;
        }
      } catch (error) {
        console.error("Indexer batch failed", error instanceof Error ? error.message : String(error));
      }
      await sleep(this.config.POLL_INTERVAL_MS, signal);
    }
  }
}
