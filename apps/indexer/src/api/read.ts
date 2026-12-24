import type { Database } from "@arynx/db";
import { arbitrageOpportunities, blocks, liquidityEvents, lpPositions, poolCandles, pools, poolTicks, protocolSnapshots, swaps, tokens } from "@arynx/db/schema";
import { getAmountsForLiquidity, sqrtRatioAtTick } from "@arynx/shared/math/cl";
import { addKnown, PRICE_SCALE, valueOf } from "../worker/pricing";
import { and, asc, count, desc, eq, gte, lte, sql, sum } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

type Pool = typeof pools.$inferSelect;
type Token = typeof tokens.$inferSelect;
type PoolSort = "tvl" | "volume" | "fees" | "apr" | "created";
type Scope = { chainId: number; db: Database };

export const rangeSeconds = { "24h": 86_400n, "7d": 604_800n, "30d": 2_592_000n, all: null };
const serializeAmount = (value: bigint | null) => value?.toString() ?? null;

async function readTokenMap({ db, chainId }: Scope) {
  const rows = await db.select().from(tokens).where(eq(tokens.chainId, chainId));
  return new Map(rows.map((row) => [row.address, row]));
}

function withAssets(row: Pool, tokenMap: Map<string, Token>) {
  return { ...row, asset0: tokenMap.get(row.token0) ?? null, asset1: tokenMap.get(row.token1) ?? null };
}

export async function listPools(scope: Scope, query: {
  engine?: "v2" | "cl"; search?: string; sort: PoolSort; order: "asc" | "desc"; limit: number; offset: number;
}) {
  const { db, chainId } = scope;
  const tokenMap = await readTokenMap(scope);
  const filter = [eq(pools.chainId, chainId)];
  if (query.engine) filter.push(eq(pools.engine, query.engine));
  if (query.search) {
    const search = `%${query.search}%`;
    filter.push(sql`(${pools.address} ilike ${search} or exists (
      select 1 from ${tokens} where ${tokens.chainId} = ${chainId}
      and ${tokens.address} in (${pools.token0}, ${pools.token1})
      and (${tokens.symbol} ilike ${search} or ${tokens.name} ilike ${search})
    ))`);
  }
  const columns = { tvl: pools.tvlUsd, volume: pools.volume24hUsd, fees: pools.fees24hUsd,
    apr: pools.apr24h, created: pools.createdBlock };
  const order = query.order === "asc" ? asc(columns[query.sort]) : desc(columns[query.sort]);
  const [rows, totals] = await Promise.all([
    db.select().from(pools).where(and(...filter)).orderBy(sql`${order} nulls last`, asc(pools.address))
      .limit(query.limit).offset(query.offset),
    db.select({ total: count() }).from(pools).where(and(...filter)),
  ]);
  return { items: rows.map((row) => withAssets(row, tokenMap)), offset: query.offset, total: totals[0]?.total ?? 0 };
}

export async function getPool(scope: Scope, address: string) {
  const [rows, tokenMap] = await Promise.all([
    scope.db.select().from(pools).where(and(eq(pools.chainId, scope.chainId), eq(pools.address, address))).limit(1),
    readTokenMap(scope),
  ]);
  return rows[0] ? withAssets(rows[0], tokenMap) : undefined;
}

export async function getCandles(
  { db, chainId }: Scope, address: string, interval: typeof poolCandles.$inferSelect.interval,
  from: bigint | undefined, to: bigint | undefined, limit: number,
) {
  const rows = await db.select().from(poolCandles).where(and(
    eq(poolCandles.chainId, chainId), eq(poolCandles.poolAddress, address), eq(poolCandles.interval, interval),
    from === undefined ? undefined : gte(poolCandles.bucketStart, from),
    to === undefined ? undefined : lte(poolCandles.bucketStart, to),
  )).orderBy(desc(poolCandles.bucketStart)).limit(limit);
  return { interval, items: rows.reverse() };
}

type ActivityQuery = {
  type?: "swap" | "mint" | "burn" | "collect"; pool?: string; wallet?: string; token?: string;
  from?: bigint; to?: bigint; cursor?: string; limit: number;
};

interface Activity {
  kind: "swap" | "mint" | "burn" | "collect";
  poolAddress: string; blockNumber: string; timestamp: string; txHash: string; logIndex: number;
  amount0: string; amount1: string; valueUsd: string | null; sender: string; recipient: string; owner: string;
  [key: string]: string | number | null;
}

export async function getActivity({ db, chainId }: Scope, query: ActivityQuery) {
  const filters: SQL[] = [];
  if (query.type) filters.push(sql`activity.kind = ${query.type}`);
  if (query.pool) filters.push(sql`activity.pool_address = ${query.pool}`);
  if (query.wallet) filters.push(sql`${query.wallet} in (activity.sender, activity.recipient, activity.owner)`);
  if (query.from !== undefined) filters.push(sql`activity.timestamp >= ${query.from}`);
  if (query.to !== undefined) filters.push(sql`activity.timestamp <= ${query.to}`);
  if (query.token) filters.push(sql`exists (
    select 1 from ${pools} where ${pools.chainId} = ${chainId} and ${pools.address} = activity.pool_address
    and ${query.token} in (${pools.token0}, ${pools.token1})
  )`);
  if (query.cursor) {
    const [block, log] = query.cursor.split("-");
    filters.push(sql`(activity.block_number, activity.log_index) < (${block}::bigint, ${log}::integer)`);
  }

  const rows = await db.execute<Activity>(sql`
    select kind, pool_address as "poolAddress", block_number::text as "blockNumber", timestamp::text,
      tx_hash as "txHash", log_index as "logIndex", amount0::text, amount1::text, value_usd::text as "valueUsd",
      sender, recipient, owner
    from (
      select 'swap' as kind, pool_address, block_number, timestamp, tx_hash, log_index, amount0_signed as amount0,
        amount1_signed as amount1, volume_usd as value_usd, sender, recipient, tx_sender as owner
      from ${swaps} where chain_id = ${chainId}
      union all
      select event_type::text, pool_address, block_number, timestamp, tx_hash, log_index, amount0, amount1, value_usd,
        sender, owner, owner
      from ${liquidityEvents} where chain_id = ${chainId}
    ) as activity
    ${filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql.empty()}
    order by activity.block_number desc, activity.log_index desc limit ${query.limit + 1}
  `);
  const items = rows.slice(0, query.limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > query.limit && last ? `${last.blockNumber}-${last.logIndex}` : null };
}

export async function analytics(scope: Scope, range: keyof typeof rangeSeconds) {
  const { db, chainId } = scope;
  const [[tip], tokenMap, topPools, [active], [allTime], engineTotals] = await Promise.all([
    db.select({ timestamp: blocks.timestamp }).from(blocks).where(eq(blocks.chainId, chainId))
      .orderBy(desc(blocks.blockNumber)).limit(1),
    readTokenMap(scope),
    listPools(scope, { sort: "tvl", order: "desc", limit: 10, offset: 0 }),
    db.select({ activePools: count() }).from(pools).where(and(eq(pools.chainId, chainId),
      sql`(${pools.engine} = 'v2' and ${pools.reserve0} > 0 and ${pools.reserve1} > 0)
        or (${pools.engine} = 'cl' and ${pools.activeLiquidity} > 0)`)),
    db.select({ feesUsd: sum(swaps.feeUsd) }).from(swaps).where(eq(swaps.chainId, chainId)),
    db.select({ engine: pools.engine, tvlUsd: sum(pools.tvlUsd) }).from(pools).where(eq(pools.chainId, chainId)).groupBy(pools.engine),
  ]);
  const stop = tip?.timestamp ?? 0n;
  const duration = rangeSeconds[range];
  const since = duration === null || duration > stop ? 0n : stop - duration;
  const interval = range === "24h" ? "1h" : "1d";
  const intervalSeconds = interval === "1h" ? 3_600n : 86_400n;
  const [[totals], snapshots] = await Promise.all([
    db.select({ volumeUsd: sum(swaps.volumeUsd), feesUsd: sum(swaps.feeUsd), txCount: count() }).from(swaps)
      .where(and(eq(swaps.chainId, chainId), gte(swaps.timestamp, since))),
    db.select().from(protocolSnapshots).where(and(eq(protocolSnapshots.chainId, chainId),
      eq(protocolSnapshots.interval, interval), gte(protocolSnapshots.bucketStart, since / intervalSeconds * intervalSeconds)))
      .orderBy(desc(protocolSnapshots.bucketStart)).limit(730),
  ]);
  const topTokens = [...tokenMap.values()].filter((token) => token.priceUsd !== null)
    .sort((a, b) => {
      const left = BigInt(a.priceUsd ?? 0);
      const right = BigInt(b.priceUsd ?? 0);
      return right > left ? 1 : right < left ? -1 : a.address.localeCompare(b.address);
    }).slice(0, 10);
  const engineTvl = { v2: null as string | null, cl: null as string | null };
  let tvlUsd: bigint | null = null;
  for (const total of engineTotals) {
    engineTvl[total.engine] = total.tvlUsd;
    if (total.tvlUsd !== null) tvlUsd = (tvlUsd ?? 0n) + BigInt(total.tvlUsd);
  }
  return {
    range, scale: 18, tvlUsd: serializeAmount(tvlUsd), engineTvl, swapCount: totals?.txCount ?? 0, activePools: active?.activePools ?? 0,
    volumeUsd: totals?.volumeUsd ?? null, feesUsd: totals?.feesUsd ?? null, cumulativeFeesUsd: allTime?.feesUsd ?? null,
    snapshots: snapshots.reverse(), topPools: topPools.items, topTokens,
  };
}

export async function getPositions(scope: Scope, owner: string) {
  const tokenMap = await readTokenMap(scope);
  const { db, chainId } = scope;
  const rows = await db.select({ position: lpPositions, pool: pools }).from(lpPositions).innerJoin(pools,
    and(eq(pools.address, lpPositions.poolAddress), eq(pools.chainId, lpPositions.chainId)))
    .where(and(eq(lpPositions.chainId, chainId), eq(lpPositions.owner, owner), sql`(${lpPositions.liquidity} > 0 or ${lpPositions.engine} = 'cl')`));
  return rows.map(({ position, pool }) => {
    const supply = BigInt(pool.totalSupply);
    const shares = BigInt(position.liquidity);
    const [underlying0, underlying1] = pool.sqrtPriceX96 !== null && position.tickLower !== null && position.tickUpper !== null
      ? getAmountsForLiquidity(BigInt(pool.sqrtPriceX96), sqrtRatioAtTick(position.tickLower), sqrtRatioAtTick(position.tickUpper), shares)
      : supply > 0n ? [shares * BigInt(pool.reserve0) / supply, shares * BigInt(pool.reserve1) / supply] : [0n, 0n];
    const token0 = tokenMap.get(pool.token0);
    const token1 = tokenMap.get(pool.token1);
    const p0 = token0?.priceUsd ? BigInt(token0.priceUsd) : undefined;
    const p1 = token1?.priceUsd ? BigInt(token1.priceUsd) : undefined;
    const currentUsd = addKnown(valueOf(underlying0, token0, p0), valueOf(underlying1, token1, p1));
    const holdUsd = position.deposited0 && position.deposited1 ? addKnown(
      valueOf(BigInt(position.deposited0), token0, p0), valueOf(BigInt(position.deposited1), token1, p1),
    ) : null;
    const delta = currentUsd !== null && holdUsd && holdUsd > 0n ? (currentUsd - holdUsd) * PRICE_SCALE / holdUsd : null;
    return { ...position, pool: withAssets(pool, tokenMap), underlying0: underlying0.toString(), underlying1: underlying1.toString(),
      currentUsd: serializeAmount(currentUsd), holdUsd: serializeAmount(holdUsd), valueChangeVsHold: serializeAmount(delta) };
  });
}

export function getTicks({ db, chainId }: Scope, address: string) {
  return db.select({ tick: poolTicks.tick, grossLiquidity: poolTicks.grossLiquidity, netLiquidity: poolTicks.netLiquidity })
    .from(poolTicks).where(and(eq(poolTicks.chainId, chainId), eq(poolTicks.poolAddress, address),
      sql`${poolTicks.grossLiquidity} > 0`)).orderBy(asc(poolTicks.tick));
}

export function listOpportunities({ db, chainId }: Scope, query: {
  strategy?: "triangular" | "v2_vs_cl"; onlyProfitable?: boolean; minProfitUsd?: bigint; limit: number;
}) {
  const table = arbitrageOpportunities;
  return db.select().from(table).where(and(
    eq(table.chainId, chainId), query.strategy ? eq(table.strategy, query.strategy) : undefined,
    query.onlyProfitable ? eq(table.isProfitable, true) : undefined,
    query.minProfitUsd === undefined ? undefined : gte(table.netProfitUsd, query.minProfitUsd.toString()),
  )).orderBy(desc(table.detectedAt), sql`${table.netProfitUsd} desc nulls last`, asc(table.id)).limit(query.limit);
}
