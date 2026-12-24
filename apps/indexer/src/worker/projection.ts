import type { DatabaseTransaction } from "@arynx/db";
import { chainEvents, liquidityEvents, lpPositions, poolCandles, pools, poolSnapshots, poolTicks, protocolSnapshots, swaps, tokens } from "@arynx/db/schema";
import { and, count, eq, gte, sql, sum } from "drizzle-orm";
import { zeroAddress } from "viem";
import { sqrtPriceX96ToPrice } from "@arynx/shared/math/cl";
import { payloadSchema } from "./events";
import type { EventPayload, Header } from "./events";
import { addKnown, derivePrices, priceRatio, PRICE_SCALE, valueOf } from "./pricing";

type Event = typeof chainEvents.$inferSelect;
type Token = typeof tokens.$inferSelect;
type Pool = typeof pools.$inferSelect;
type Position = typeof lpPositions.$inferSelect;
type PoolTick = typeof poolTicks.$inferSelect;
type NftEvent = Extract<EventPayload, { kind: `nft_${string}` }>;
type CLLiquidity = Extract<EventPayload, { kind: "cl_mint" | "cl_burn" | "cl_collect" }>;
type Swap = typeof swaps.$inferInsert;
type Liquidity = typeof liquidityEvents.$inferInsert;

const candles = [
  ["1m", 60n], ["5m", 300n], ["15m", 900n], ["1h", 3_600n], ["4h", 14_400n], ["1d", 86_400n],
] as const;
const snapshots = [["1h", 3_600n], ["1d", 86_400n]] as const;
const string = (amount: bigint | null) => amount?.toString() ?? null;

function sqlAdd(column: typeof poolCandles.volumeUsd | typeof poolCandles.feesUsd, name: "volume_usd" | "fees_usd") {
  const other = sql`excluded.${sql.identifier(name)}`;
  return sql`case when ${column} is null and ${other} is null then null else coalesce(${column}, 0) + coalesce(${other}, 0) end`;
}

class Projection {
  readonly tokenMap: Map<string, Token>;
  readonly poolMap: Map<string, Pool>;
  readonly positions: Map<string, Position>;
  private readonly ticks: Map<string, PoolTick>;
  private readonly dirtyTicks = new Set<string>();
  private prices?: Map<string, bigint>;
  private lastMints = new Map<string, bigint>();
  private lastBurns = new Map<string, bigint>();

  constructor(
    private readonly tx: DatabaseTransaction,
    private readonly chainId: number,
    private readonly anchor: string,
    existingTokens: Token[],
    existingPools: Pool[],
    existingPositions: Position[],
    existingTicks: PoolTick[],
  ) {
    this.tokenMap = new Map(existingTokens.map((row) => [row.address, row]));
    this.poolMap = new Map(existingPools.map((row) => [row.address, row]));
    this.positions = new Map(existingPositions.map((row) => [row.id, row]));
    this.ticks = new Map(existingTicks.map((row) => [`${row.poolAddress}:${row.tick}`, row]));
  }

  private value(amount: bigint, address: string) {
    this.prices ??= derivePrices(this.anchor, this.tokenMap, this.poolMap.values());
    return valueOf(amount, this.tokenMap.get(address), this.prices.get(address));
  }

  private pairValue(pool: Pool, amount0: bigint, amount1: bigint) {
    return addKnown(this.value(amount0, pool.token0), this.value(amount1, pool.token1));
  }

  private position(poolAddress: string, owner: string) {
    const id = `${poolAddress}:${owner}`;
    let entry = this.positions.get(id);
    if (!entry) {
      entry = {
        id, chainId: this.chainId, poolAddress, engine: "v2", owner, liquidity: "0",
        deposited0: "0", deposited1: "0", entryPrice: null, entryUsd: "0",
        earnedFee0: "0", earnedFee1: "0",
        tokenId: null, tickLower: null, tickUpper: null,
        unclaimedFee0: null, unclaimedFee1: null, collectedFee0: null, collectedFee1: null,
      };
      this.positions.set(id, entry);
    }
    return entry;
  }

  private updateEntry(pool: Pool, position: Position) {
    position.entryPrice = string(priceRatio(
      BigInt(position.deposited0 ?? 0), BigInt(position.deposited1 ?? 0),
      this.tokenMap.get(pool.token0), this.tokenMap.get(pool.token1),
    ));
  }

  private transfer(pool: Pool, event: Event, payload: Extract<EventPayload, { kind: "transfer" }>) {
    const amount = BigInt(payload.value);
    if (amount === 0n || payload.from === payload.to) return;
    let removed0 = 0n;
    let removed1 = 0n;
    let removedUsd: bigint | null = 0n;
    if (payload.from === zeroAddress) {
      pool.totalSupply = (BigInt(pool.totalSupply) + amount).toString();
      this.lastMints.set(`${event.txHash}:${pool.address}:${payload.to}`, amount);
    } else {
      const source = this.position(pool.address, payload.from);
      const previous = BigInt(source.liquidity);
      if (amount > previous) throw new Error(`Incomplete LP transfer history at block ${event.blockNumber}`);
      source.liquidity = (previous - amount).toString();
      removed0 = BigInt(source.deposited0 ?? 0) * amount / previous;
      removed1 = BigInt(source.deposited1 ?? 0) * amount / previous;
      removedUsd = source.entryUsd === null ? null : BigInt(source.entryUsd) * amount / previous;
      source.deposited0 = (BigInt(source.deposited0 ?? 0) - removed0).toString();
      source.deposited1 = (BigInt(source.deposited1 ?? 0) - removed1).toString();
      source.entryUsd = removedUsd === null ? (source.liquidity === "0" ? "0" : null) :
        (BigInt(source.entryUsd ?? 0) - removedUsd).toString();
      this.updateEntry(pool, source);
    }
    if (payload.to === zeroAddress) {
      pool.totalSupply = (BigInt(pool.totalSupply) - amount).toString();
      this.lastBurns.set(`${event.txHash}:${pool.address}`, amount);
    } else {
      const destination = this.position(pool.address, payload.to);
      destination.liquidity = (BigInt(destination.liquidity) + amount).toString();
      destination.deposited0 = (BigInt(destination.deposited0 ?? 0) + removed0).toString();
      destination.deposited1 = (BigInt(destination.deposited1 ?? 0) + removed1).toString();
      destination.entryUsd = string(addKnown(destination.entryUsd === null ? null : BigInt(destination.entryUsd), removedUsd));
      this.updateEntry(pool, destination);
    }
  }

  private liquidity(pool: Pool, event: Event, payload: Extract<EventPayload, { kind: "mint" | "burn" }>): Liquidity {
    const amount0 = BigInt(payload.amount0);
    const amount1 = BigInt(payload.amount1);
    const depositValue = this.pairValue(pool, amount0, amount1);
    const owner = payload.kind === "mint" ? payload.to : payload.txSender;
    let delta: bigint | undefined;
    if (payload.kind === "mint") {
      const position = this.position(pool.address, owner);
      position.deposited0 = (BigInt(position.deposited0 ?? 0) + amount0).toString();
      position.deposited1 = (BigInt(position.deposited1 ?? 0) + amount1).toString();
      position.entryUsd = string(addKnown(position.entryUsd === null ? null : BigInt(position.entryUsd), depositValue));
      this.updateEntry(pool, position);
      const key = `${event.txHash}:${pool.address}:${owner}`;
      delta = this.lastMints.get(key);
      this.lastMints.delete(key);
    } else {
      const key = `${event.txHash}:${pool.address}`;
      delta = this.lastBurns.get(key);
      if (delta !== undefined) delta = -delta;
      this.lastBurns.delete(key);
    }
    return {
      chainId: this.chainId, txHash: event.txHash, logIndex: event.logIndex, poolAddress: pool.address,
      engine: "v2", eventType: payload.kind, owner, liquidityDelta: delta?.toString() ?? null,
      amount0: payload.amount0, amount1: payload.amount1, valueUsd: string(depositValue),
      blockNumber: event.blockNumber, timestamp: event.timestamp, sender: payload.sender,
    };
  }

  private swap(pool: Pool, event: Event, payload: Extract<EventPayload, { kind: "swap" }>): Swap {
    const [in0, in1, out0, out1] = [payload.amount0In, payload.amount1In, payload.amount0Out, payload.amount1Out].map(BigInt) as
      [bigint, bigint, bigint, bigint];
    const bps = BigInt(pool.feeBps);
    const fee0 = in0 * bps / 10_000n;
    const fee1 = in1 * bps / 10_000n;
    const supply = BigInt(pool.totalSupply);
    if (supply > 0n) {
      for (const position of this.positions.values()) {
        if (position.poolAddress !== pool.address || position.liquidity === "0") continue;
        const shares = BigInt(position.liquidity);
        position.earnedFee0 = (BigInt(position.earnedFee0) + fee0 * shares / supply).toString();
        position.earnedFee1 = (BigInt(position.earnedFee1) + fee1 * shares / supply).toString();
      }
    }
    const priceAfter = priceRatio(BigInt(pool.reserve0), BigInt(pool.reserve1), this.tokenMap.get(pool.token0), this.tokenMap.get(pool.token1));
    const volume = this.pairValue(pool, in0, in1) ?? this.pairValue(pool, out0, out1);
    return {
      chainId: this.chainId, txHash: event.txHash, logIndex: event.logIndex, poolAddress: pool.address,
      engine: "v2", blockNumber: event.blockNumber, timestamp: event.timestamp, sender: payload.sender, recipient: payload.to,
      txSender: payload.txSender, amount0In: payload.amount0In, amount1In: payload.amount1In,
      amount0Out: payload.amount0Out, amount1Out: payload.amount1Out, amount0Signed: (in0 - out0).toString(),
      amount1Signed: (in1 - out1).toString(), feeAmount0: fee0.toString(), feeAmount1: fee1.toString(),
      priceAfter: string(priceAfter), volumeUsd: string(volume), feeUsd: string(this.pairValue(pool, fee0, fee1)),
    };
  }

  private nft(event: Event, payload: NftEvent) {
    const id = `cl:${event.address}:${payload.tokenId}`;
    if (payload.kind === "nft_mint") {
      const pool = this.poolMap.get(payload.pool);
      if (!pool) throw new Error(`Unknown NFT position pool ${payload.pool}`);
      const position: Position = {
        id, chainId: this.chainId, poolAddress: pool.address, owner: payload.owner, engine: "cl",
        tokenId: payload.tokenId, tickLower: payload.lower, tickUpper: payload.upper, liquidity: payload.liquidity,
        deposited0: payload.amount0, deposited1: payload.amount1,
        entryPrice: this.clPrice(pool), entryUsd: string(this.pairValue(pool, BigInt(payload.amount0), BigInt(payload.amount1))),
        earnedFee0: "0", earnedFee1: "0", unclaimedFee0: null, unclaimedFee1: null, collectedFee0: "0", collectedFee1: "0",
      };
      this.positions.set(id, position);
      return;
    }
    const position = this.positions.get(id);
    if (!position) throw new Error(`Missing manager position ${id}`);
    if (payload.kind === "nft_transfer") {
      position.owner = payload.to;
      return;
    }
    if (payload.kind === "nft_collect") {
      position.collectedFee0 = (BigInt(position.collectedFee0 ?? 0) + BigInt(payload.amount0)).toString();
      position.collectedFee1 = (BigInt(position.collectedFee1 ?? 0) + BigInt(payload.amount1)).toString();
      return;
    }
    const pool = this.poolMap.get(position.poolAddress);
    if (!pool) throw new Error(`Unknown NFT position pool ${position.poolAddress}`);
    const shares = BigInt(position.liquidity);
    const change = BigInt(payload.liquidity);
    const amount0 = BigInt(position.deposited0 ?? 0);
    const amount1 = BigInt(position.deposited1 ?? 0);
    const entryUsd = position.entryUsd === null ? null : BigInt(position.entryUsd);
    if (payload.kind === "nft_increase") {
      const added0 = BigInt(payload.amount0);
      const added1 = BigInt(payload.amount1);
      const price = this.clPrice(pool);
      position.entryPrice = price === null || (shares > 0n && position.entryPrice === null) ? null
        : ((BigInt(position.entryPrice ?? 0) * shares + BigInt(price) * change) / (shares + change)).toString();
      position.liquidity = (shares + change).toString();
      position.deposited0 = (amount0 + added0).toString();
      position.deposited1 = (amount1 + added1).toString();
      position.entryUsd = string(addKnown(shares === 0n ? 0n : entryUsd, this.pairValue(pool, added0, added1)));
    } else if (change > 0n) {
      const remaining = shares - change;
      position.liquidity = remaining.toString();
      position.deposited0 = (amount0 * remaining / shares).toString();
      position.deposited1 = (amount1 * remaining / shares).toString();
      position.entryUsd = entryUsd === null ? null : (entryUsd * remaining / shares).toString();
    }
  }

  private clPrice(pool: Pool) {
    const token0 = this.tokenMap.get(pool.token0);
    const token1 = this.tokenMap.get(pool.token1);
    return token0 && token1 && pool.sqrtPriceX96 !== null
      ? sqrtPriceX96ToPrice(BigInt(pool.sqrtPriceX96), token0.decimals, token1.decimals).toString()
      : null;
  }

  private updateTick(pool: Pool, tick: number, delta: bigint, lower: boolean) {
    const key = `${pool.address}:${tick}`;
    const row = this.ticks.get(key) ?? {
      chainId: this.chainId, poolAddress: pool.address, tick, grossLiquidity: "0", netLiquidity: "0",
    };
    row.grossLiquidity = (BigInt(row.grossLiquidity) + delta).toString();
    row.netLiquidity = (BigInt(row.netLiquidity) + (lower ? delta : -delta)).toString();
    this.ticks.set(key, row);
    this.dirtyTicks.add(key);
  }

  private clBalances(pool: Pool, delta0: bigint, delta1: bigint) {
    const balance0 = BigInt(pool.reserve0) + delta0;
    const balance1 = BigInt(pool.reserve1) + delta1;
    if (balance0 < 0n || balance1 < 0n) throw new Error(`Incomplete CL balance history for ${pool.address}`);
    pool.reserve0 = balance0.toString();
    pool.reserve1 = balance1.toString();
    this.prices = undefined;
  }

  private clLiquidity(pool: Pool, event: Event, payload: CLLiquidity): Liquidity {
    const amount0 = BigInt(payload.amount0);
    const amount1 = BigInt(payload.amount1);
    let liquidityDelta: bigint | null = null;
    if (payload.kind === "cl_collect") {
      this.clBalances(pool, -amount0, -amount1);
    } else {
      const mint = payload.kind === "cl_mint";
      liquidityDelta = BigInt(payload.liquidity) * (mint ? 1n : -1n);
      if (mint) this.clBalances(pool, amount0, amount1);
      if (liquidityDelta !== 0n) {
        this.updateTick(pool, payload.lower, liquidityDelta, true);
        this.updateTick(pool, payload.upper, liquidityDelta, false);
        if (pool.currentTick !== null && pool.currentTick >= payload.lower && pool.currentTick < payload.upper) {
          pool.activeLiquidity = (BigInt(pool.activeLiquidity ?? 0) + liquidityDelta).toString();
        }
      }
    }
    const type = { cl_mint: "mint", cl_burn: "burn", cl_collect: "collect" } as const;
    return {
      chainId: this.chainId, poolAddress: pool.address, txHash: event.txHash, logIndex: event.logIndex, engine: "cl",
      eventType: type[payload.kind], owner: payload.txSender, sender: payload.owner,
      tickLower: payload.lower, tickUpper: payload.upper, liquidityDelta: string(liquidityDelta),
      amount0: payload.amount0, amount1: payload.amount1, valueUsd: string(this.pairValue(pool, amount0, amount1)),
      blockNumber: event.blockNumber, timestamp: event.timestamp,
    };
  }

  private clSwap(pool: Pool, event: Event, payload: Extract<EventPayload, { kind: "cl_swap" }>): Swap {
    const amount0 = BigInt(payload.amount0);
    const amount1 = BigInt(payload.amount1);
    const in0 = amount0 > 0n ? amount0 : 0n;
    const in1 = amount1 > 0n ? amount1 : 0n;
    const out0 = amount0 < 0n ? -amount0 : 0n;
    const out1 = amount1 < 0n ? -amount1 : 0n;
    const fee0 = in0 > 0n ? BigInt(payload.feeAmount) : 0n;
    const fee1 = in1 > 0n ? BigInt(payload.feeAmount) : 0n;
    this.clBalances(pool, amount0, amount1);
    pool.sqrtPriceX96 = payload.price;
    pool.currentTick = payload.tick;
    pool.activeLiquidity = payload.liquidity;
    const volume = this.pairValue(pool, in0, in1) ?? this.pairValue(pool, out0, out1);
    return {
      chainId: this.chainId, txHash: event.txHash, logIndex: event.logIndex, poolAddress: pool.address, engine: "cl",
      blockNumber: event.blockNumber, timestamp: event.timestamp, sender: payload.sender, recipient: payload.to,
      txSender: payload.txSender, amount0In: in0.toString(), amount1In: in1.toString(),
      amount0Out: out0.toString(), amount1Out: out1.toString(), amount0Signed: payload.amount0, amount1Signed: payload.amount1,
      feeAmount0: fee0.toString(), feeAmount1: fee1.toString(), priceAfter: this.clPrice(pool),
      volumeUsd: string(volume), feeUsd: string(this.pairValue(pool, fee0, fee1)),
    };
  }

  private async recordCandles(row: Swap) {
    if (row.priceAfter === null || row.priceAfter === undefined) return;
    const price = row.priceAfter;
    for (const [interval, duration] of candles) {
      await this.tx.insert(poolCandles).values({
        chainId: this.chainId, poolAddress: row.poolAddress, interval, bucketStart: row.timestamp / duration * duration,
        open: price, high: price, low: price, close: price, volumeUsd: row.volumeUsd, feesUsd: row.feeUsd, txCount: 1,
      }).onConflictDoUpdate({
        target: [poolCandles.chainId, poolCandles.poolAddress, poolCandles.interval, poolCandles.bucketStart],
        set: {
          high: sql`greatest(${poolCandles.high}, excluded.high)`,
          low: sql`least(${poolCandles.low}, excluded.low)`, close: price,
          volumeUsd: sqlAdd(poolCandles.volumeUsd, "volume_usd"), feesUsd: sqlAdd(poolCandles.feesUsd, "fees_usd"),
          txCount: sql`${poolCandles.txCount} + 1`,
        },
      });
    }
  }

  async applyBlock(events: Event[]) {
    const swapRows: Swap[] = [];
    const liquidityRows: Liquidity[] = [];
    this.lastMints = new Map();
    this.lastBurns = new Map();
    for (const event of events) {
      const data = payloadSchema.parse(event.payload);
      if (data.kind === "pair" || data.kind === "cl_pool") {
        const cl = data.kind === "cl_pool" ? data : undefined;
        for (const token of [data.meta0, data.meta1]) {
          if (token && !this.tokenMap.has(token.address)) this.tokenMap.set(token.address, {
            ...token, chainId: this.chainId, isUsdAnchor: token.address === this.anchor, logoUri: null,
            priceUsd: null, priceUpdatedAt: null,
          });
        }
        this.poolMap.set(event.address, {
          chainId: this.chainId, address: event.address, engine: cl ? "cl" : "v2", token0: data.token0, token1: data.token1,
          feeBps: cl ? cl.fee / 100 : 30, tickSpacing: cl?.tickSpacing ?? null, createdBlock: event.blockNumber, createdTx: event.txHash,
          reserve0: "0", reserve1: "0", totalSupply: "0", sqrtPriceX96: null, currentTick: null,
          activeLiquidity: null, tvlUsd: null, volume24hUsd: null, fees24hUsd: null, apr24h: null,
        });
        this.prices = undefined;
        continue;
      }
      if (data.kind === "nft_mint" || data.kind === "nft_transfer" || data.kind === "nft_increase" ||
        data.kind === "nft_decrease" || data.kind === "nft_collect") {
        this.nft(event, data);
        continue;
      }
      const pool = this.poolMap.get(event.address);
      if (!pool) throw new Error(`Indexed pool is missing for event ${event.txHash}`);

      switch (data.kind) {
        case "cl_init":
          pool.sqrtPriceX96 = data.price;
          pool.currentTick = data.tick;
          pool.activeLiquidity = "0";
          break;
        case "cl_mint":
        case "cl_burn":
        case "cl_collect":
          liquidityRows.push(this.clLiquidity(pool, event, data));
          break;
        case "cl_swap":
          swapRows.push(this.clSwap(pool, event, data));
          break;
        case "sync":
          pool.reserve0 = data.reserve0;
          pool.reserve1 = data.reserve1;
          this.prices = undefined;
          break;
        case "transfer":
          this.transfer(pool, event, data);
          break;
        case "swap":
          swapRows.push(this.swap(pool, event, data));
          break;
        case "mint":
        case "burn":
          liquidityRows.push(this.liquidity(pool, event, data));
          break;
      }
    }
    if (swapRows.length) {
      const inserted = await this.tx.insert(swaps).values(swapRows).onConflictDoNothing()
        .returning({ hash: swaps.txHash, index: swaps.logIndex });
      const keys = new Set(inserted.map(({ hash, index }) => `${hash}:${index}`));
      for (const row of swapRows) if (keys.has(`${row.txHash}:${row.logIndex}`)) await this.recordCandles(row);
    }
    if (liquidityRows.length) await this.tx.insert(liquidityEvents).values(liquidityRows).onConflictDoNothing();
  }

  private async swapStats(since: bigint) {
    const rows = await this.tx.select({
      address: swaps.poolAddress, volumeUsd: sum(swaps.volumeUsd), feesUsd: sum(swaps.feeUsd), txCount: count(),
    }).from(swaps).where(and(eq(swaps.chainId, this.chainId), gte(swaps.timestamp, since))).groupBy(swaps.poolAddress);
    return new Map(rows.map((row) => [row.address, row]));
  }

  async recordSnapshots(timestamp: bigint) {
    for (const [interval, duration] of snapshots) {
      const bucketStart = timestamp / duration * duration;
      const stats = await this.swapStats(bucketStart);
      let tvl: bigint | null = null;
      let volume: bigint | null = null;
      let fees: bigint | null = null;
      let txCount = 0;
      let activePools = 0;
      for (const pool of this.poolMap.values()) {
        const value = this.pairValue(pool, BigInt(pool.reserve0), BigInt(pool.reserve1));
        const statsRow = stats.get(pool.address);
        const metrics = {
          reserve0: pool.reserve0, reserve1: pool.reserve1, tvlUsd: string(value),
          volumeUsd: statsRow?.volumeUsd ?? null, feesUsd: statsRow?.feesUsd ?? null, txCount: statsRow?.txCount ?? 0,
        };
        await this.tx.insert(poolSnapshots).values({
          chainId: this.chainId, poolAddress: pool.address, interval, bucketStart, ...metrics,
        }).onConflictDoUpdate({
          target: [poolSnapshots.chainId, poolSnapshots.poolAddress, poolSnapshots.interval, poolSnapshots.bucketStart],
          set: metrics,
        });
        if (value !== null) tvl = (tvl ?? 0n) + value;
        if (metrics.volumeUsd !== null) volume = (volume ?? 0n) + BigInt(metrics.volumeUsd);
        if (metrics.feesUsd !== null) fees = (fees ?? 0n) + BigInt(metrics.feesUsd);
        txCount += metrics.txCount;
        if (pool.engine === "cl" ? BigInt(pool.activeLiquidity ?? 0) > 0n : pool.reserve0 !== "0" && pool.reserve1 !== "0") activePools++;
      }
      const metrics = { tvlUsd: string(tvl), volumeUsd: string(volume), feesUsd: string(fees), txCount, activePools };
      await this.tx.insert(protocolSnapshots).values({ chainId: this.chainId, interval, bucketStart, ...metrics })
        .onConflictDoUpdate({ target: [protocolSnapshots.chainId, protocolSnapshots.interval, protocolSnapshots.bucketStart], set: metrics });
    }
  }

  async save(timestamp: bigint) {
    const stats = await this.swapStats(timestamp > 86_400n ? timestamp - 86_400n : 0n);
    for (const pool of this.poolMap.values()) {
      const tvl = this.pairValue(pool, BigInt(pool.reserve0), BigInt(pool.reserve1));
      const poolStats = stats.get(pool.address);
      const fees24hUsd = poolStats?.feesUsd ?? null;
      const apr24h = fees24hUsd !== null && tvl && tvl > 0n ? (BigInt(fees24hUsd) * 365n * PRICE_SCALE / tvl).toString() : null;
      const metrics = {
        reserve0: pool.reserve0, reserve1: pool.reserve1, totalSupply: pool.totalSupply, tvlUsd: string(tvl),
        sqrtPriceX96: pool.sqrtPriceX96, currentTick: pool.currentTick, activeLiquidity: pool.activeLiquidity,
        volume24hUsd: poolStats?.volumeUsd ?? null, fees24hUsd, apr24h,
      };
      await this.tx.insert(pools).values({ ...pool, ...metrics }).onConflictDoUpdate({
        target: [pools.chainId, pools.address], set: metrics,
      });
    }
    for (const token of this.tokenMap.values()) {
      this.prices ??= derivePrices(this.anchor, this.tokenMap, this.poolMap.values());
      const price = this.prices.get(token.address);
      const metrics = { priceUsd: price?.toString() ?? null, priceUpdatedAt: price === undefined ? null : timestamp };
      await this.tx.insert(tokens).values({ ...token, ...metrics }).onConflictDoUpdate({
        target: [tokens.chainId, tokens.address], set: metrics,
      });
    }
    for (const key of this.dirtyTicks) {
      const tick = this.ticks.get(key);
      if (!tick) throw new Error(`Missing dirty tick ${key}`);
      await this.tx.insert(poolTicks).values(tick).onConflictDoUpdate({
        target: [poolTicks.chainId, poolTicks.poolAddress, poolTicks.tick],
        set: { grossLiquidity: tick.grossLiquidity, netLiquidity: tick.netLiquidity },
      });
    }
    for (const position of this.positions.values()) {
      await this.tx.insert(lpPositions).values(position).onConflictDoUpdate({
        target: [lpPositions.chainId, lpPositions.id],
        set: {
          liquidity: position.liquidity, deposited0: position.deposited0, deposited1: position.deposited1,
          entryUsd: position.entryUsd, entryPrice: position.entryPrice,
          earnedFee0: position.earnedFee0, earnedFee1: position.earnedFee1, owner: position.owner,
          collectedFee0: position.collectedFee0, collectedFee1: position.collectedFee1,
        },
      });
    }
  }
}

export async function projectEvents(
  tx: DatabaseTransaction, chainId: number, anchor: string, events: Event[], tip: Header,
) {
  const [tokenRows, poolRows, positionRows, tickRows] = await Promise.all([
    tx.select().from(tokens).where(eq(tokens.chainId, chainId)),
    tx.select().from(pools).where(eq(pools.chainId, chainId)),
    tx.select().from(lpPositions).where(eq(lpPositions.chainId, chainId)),
    tx.select().from(poolTicks).where(eq(poolTicks.chainId, chainId)),
  ]);
  const projection = new Projection(tx, chainId, anchor, tokenRows, poolRows, positionRows, tickRows);
  for (let start = 0; start < events.length;) {
    const first = events[start];
    if (!first) break;
    let end = start + 1;
    while (end < events.length && events[end]?.blockNumber === first.blockNumber) end++;
    await projection.applyBlock(events.slice(start, end));
    await projection.recordSnapshots(first.timestamp);
    start = end;
  }
  await projection.save(events.at(-1)?.timestamp ?? tip.timestamp);
}
