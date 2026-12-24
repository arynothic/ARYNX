import type { Database } from "@arynx/db";
import { arbitrageOpportunities, blocks, pools, syncCursors, tokens } from "@arynx/db/schema";
import { CLPoolAbi } from "@arynx/shared/abis";
import { optimizeBounded, profitAfterGas } from "@arynx/shared/math/arbitrage";
import { MAX_SQRT_RATIO, MIN_SQRT_RATIO, Q96 } from "@arynx/shared/math/cl";
import { getAmountOut } from "@arynx/shared/math/v2";
import { arbitrageLeg } from "@arynx/shared/schemas/api";
import { and, eq, sql } from "drizzle-orm";
import { isAddress } from "viem";
import type { z } from "zod";
import type { ChainClient, IndexerConfig } from "../config";
import { cursorFor } from "../worker/indexer";
import { valueOf } from "../worker/pricing";

type Pool = typeof pools.$inferSelect;
type Asset = typeof tokens.$inferSelect;
type Leg = z.infer<typeof arbitrageLeg>;
type Opportunity = typeof arbitrageOpportunities.$inferInsert;
type Strategy = "triangular" | "v2_vs_cl";
type Edge = { pool: Pool; from: Asset; to: Asset; reserveIn: bigint; reserveOut: bigint; zeroForOne: boolean };
type Route = { strategy: Strategy; legs: Edge[] };
type Evaluation = { amount: bigint; output: bigint; fees: bigint; legs: Leg[] };

function edgesFor(pool: Pool, assets: Map<string, Asset>): Edge[] {
  const token0 = assets.get(pool.token0);
  const token1 = assets.get(pool.token1);
  const reserve0 = BigInt(pool.reserve0);
  const reserve1 = BigInt(pool.reserve1);
  if (!token0 || !token1 || reserve0 === 0n || reserve1 === 0n) return [];
  if (pool.engine === "cl" && (!pool.sqrtPriceX96 || !pool.activeLiquidity || pool.activeLiquidity === "0")) return [];
  return [
    { pool, from: token0, to: token1, reserveIn: reserve0, reserveOut: reserve1, zeroForOne: true },
    { pool, from: token1, to: token0, reserveIn: reserve1, reserveOut: reserve0, zeroForOne: false },
  ];
}

function spot(edge: Edge): [bigint, bigint] {
  if (edge.pool.engine === "v2") return [edge.reserveOut, edge.reserveIn];
  const priceSquared = BigInt(edge.pool.sqrtPriceX96 ?? 0) ** 2n;
  return edge.zeroForOne ? [priceSquared, Q96 ** 2n] : [Q96 ** 2n, priceSquared];
}

function spotSpread(legs: Edge[]) {
  let numerator = 1n;
  let denominator = 1n;
  for (const leg of legs) {
    const [out, input] = spot(leg);
    numerator *= out;
    denominator *= input;
  }
  return (numerator - denominator) * 10_000n / denominator;
}

function routesFor(markets: Pool[], assets: Map<string, Asset>): Route[] {
  const edges = markets.flatMap((pool) => edgesFor(pool, assets));
  const v2 = new Map<string, Edge[]>();
  const cl = new Map<string, Edge[]>();
  for (const edge of edges) {
    const graph = edge.pool.engine === "v2" ? v2 : cl;
    const outgoing = graph.get(edge.from.address) ?? [];
    outgoing.push(edge);
    graph.set(edge.from.address, outgoing);
  }
  const routes: Route[] = [];
  for (const first of edges) {
    const base = first.from;
    if (base.priceUsd === null) continue;
    const opposite = first.pool.engine === "v2" ? cl : v2;
    for (const last of opposite.get(first.to.address) ?? []) {
      if (last.to.address === base.address) routes.push({ strategy: "v2_vs_cl", legs: [first, last] });
    }
    if (first.pool.engine !== "v2") continue;
    for (const second of v2.get(first.to.address) ?? []) {
      if (second.to.address === base.address) continue;
      for (const last of v2.get(second.to.address) ?? []) {
        if (last.to.address === base.address) routes.push({ strategy: "triangular", legs: [first, second, last] });
      }
    }
  }
  return routes;
}

async function simulate(client: ChainClient, route: Route, input: bigint, blockNumber: bigint): Promise<Evaluation | undefined> {
  let amount = input;
  let fees = 0n;
  const legs: Leg[] = [];
  for (const edge of route.legs) {
    const { pool, from, to, reserveIn, reserveOut, zeroForOne } = edge;
    if (!isAddress(pool.address) || !isAddress(from.address) || !isAddress(to.address)) return;
    let output: bigint;
    let fee: bigint;
    if (pool.engine === "v2") {
      output = getAmountOut(amount, reserveIn, reserveOut);
      fee = amount * BigInt(pool.feeBps) / 10_000n;
    } else {
      const quote = await client.readContract({
        address: pool.address, abi: CLPoolAbi, functionName: "quoteSwap", blockNumber,
        args: [zeroForOne, amount, zeroForOne ? MIN_SQRT_RATIO + 1n : MAX_SQRT_RATIO - 1n],
      });
      if (quote[0] !== amount) return;
      output = quote[1];
      fee = quote[2];
    }
    if (output === 0n || from.priceUsd === null) return;
    const feeUsd = valueOf(fee, from, BigInt(from.priceUsd));
    if (feeUsd === null) return;
    fees += feeUsd;
    legs.push({
      pool: pool.address, engine: pool.engine, from: from.address, to: to.address,
      inputSymbol: from.symbol, inputDecimals: from.decimals, outputSymbol: to.symbol, outputDecimals: to.decimals,
      reserveIn: reserveIn.toString(), reserveOut: reserveOut.toString(),
      amountIn: amount.toString(), amountOut: output.toString(), fee: fee.toString(),
    });
    amount = output;
  }
  return { amount: input, output: amount, fees, legs };
}

async function sizeRoute(client: ChainClient, route: Route, block: bigint) {
  const first = route.legs[0];
  if (!first) return;
  const maximum = first.reserveIn / 3n;
  if (maximum <= 0n) return;
  const cache = new Map<bigint, Promise<Evaluation | undefined>>();
  function quote(amount: bigint) {
    let pending = cache.get(amount);
    if (!pending) {
      pending = simulate(client, route, amount, block);
      cache.set(amount, pending);
    }
    return pending;
  }

  const result = await optimizeBounded(maximum, async (amount) => {
    const candidate = await quote(amount);
    return candidate ? candidate.output - amount : -maximum;
  });
  if (result.amount > 0n) return quote(result.amount);

  // Try a small, executable trade for fee-negative near misses.
  for (const amount of [first.reserveIn / 1_000n, first.reserveIn / 100n, maximum]) {
    if (amount > 0n) {
      const candidate = await quote(amount);
      if (candidate) return candidate;
    }
  }
}

export async function scanArbitrage(db: Database, client: ChainClient, config: IndexerConfig) {
  const chainId = config.CHAIN_ID;
  const snapshot = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${chainId}::bigint)`);
    const [cursor] = await tx.select().from(syncCursors).where(cursorFor(config));
    if (!cursor) return;
    const [block] = await tx.select().from(blocks).where(and(eq(blocks.chainId, chainId), eq(blocks.blockNumber, cursor.lastBlock)));
    if (!block) return;
    const markets = await tx.select().from(pools).where(eq(pools.chainId, chainId)).orderBy(pools.address);
    const assets = await tx.select().from(tokens).where(eq(tokens.chainId, chainId));
    return { block, markets, assets: new Map(assets.map((asset) => [asset.address, asset])) };
  });
  if (!snapshot) return;
  const { block, markets, assets } = snapshot;
  const native = config.WETH_ADDRESS ? assets.get(config.WETH_ADDRESS) : undefined;
  const gasPrice = native?.priceUsd ? await client.getGasPrice() : null;
  const candidates = routesFor(markets, assets).map((route) => ({ route, spread: spotSpread(route.legs) }))
    .sort((a, b) => a.spread > b.spread ? -1 : a.spread < b.spread ? 1 : 0);
  const selected = (["triangular", "v2_vs_cl"] as const).flatMap((strategy) =>
    candidates.filter(({ route }) => route.strategy === strategy).slice(0, 6));
  const rows: Opportunity[] = [];
  for (const { route, spread } of selected) {
    const asset = route.legs[0]?.from;
    if (!asset?.priceUsd) continue;
    const result = await sizeRoute(client, route, block.blockNumber);
    if (!result) continue;
    const afterFees = valueOf(result.output - result.amount, asset, BigInt(asset.priceUsd));
    if (afterFees === null) continue;
    const gas = gasPrice !== null && native?.priceUsd
      ? valueOf(gasPrice * config.ARB_GAS_PER_HOP * BigInt(result.legs.length), native, BigInt(native.priceUsd))
      : null;
    const net = gas === null ? null : profitAfterGas(afterFees, gas);
    const routeKey = result.legs.map(({ pool, from }) => `${pool}:${from}`).join("/");
    rows.push({
      id: `${chainId}:${block.hash}:${routeKey}`, chainId, detectedAt: block.timestamp, blockNumber: block.blockNumber,
      strategy: route.strategy, route: result.legs, optimalAmountIn: result.amount.toString(), inputToken: asset.address,
      grossProfitUsd: (afterFees + result.fees).toString(), swapFeesUsd: result.fees.toString(),
      estimatedGasUsd: gas?.toString() ?? null, netProfitUsd: net?.toString() ?? null,
      spreadBps: spread >= -2_147_483_648n && spread <= 2_147_483_647n ? Number(spread) : null,
      isProfitable: net !== null && net > 0n, status: "observed",
    });
  }
  if (!rows.length) return;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${chainId}::bigint)`);
    const [tip] = await tx.select({ hash: blocks.hash }).from(blocks)
      .where(and(eq(blocks.chainId, chainId), eq(blocks.blockNumber, block.blockNumber)));
    if (tip?.hash !== block.hash) return;
    const inserted = await tx.insert(arbitrageOpportunities).values(rows).onConflictDoNothing().returning({ id: arbitrageOpportunities.id });
    return { type: "arbitrage" as const, block: block.blockNumber, events: inserted.length };
  });
}
