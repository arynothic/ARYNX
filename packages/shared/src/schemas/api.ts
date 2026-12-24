import { isAddress, isHash } from "viem";
import type { Address, Hash } from "viem";
import { z } from "zod";

export const apiAddress = z.custom<Address>((value) => typeof value === "string" && isAddress(value))
  .transform((value) => value.toLowerCase() as Address);
export const integerText = z.string().regex(/^-?\d+$/);
const amount = integerText.nullable();
const hash = z.custom<Hash>((value) => typeof value === "string" && isHash(value));
export const candleInterval = z.enum(["1m", "5m", "15m", "1h", "4h", "1d"]);
export const engineName = z.enum(["v2", "cl"]);
export const activityType = z.enum(["swap", "mint", "burn", "collect"]);
export const rangeName = z.enum(["24h", "7d", "30d", "all"]);
const fixedDecimals = z.number().int().nonnegative();
const tokenLabel = z.object({ address: apiAddress, symbol: z.string(), name: z.string(), decimals: fixedDecimals });

export const healthResponse = z.object({
  chainId: z.number(), database: z.literal("ok"), chainHead: integerText, indexedBlock: amount, lagBlocks: amount, ready: z.boolean(),
});

export const tokensResponse = z.array(tokenLabel.extend({
  isUsdAnchor: z.boolean(), priceUsd: amount, priceUpdatedAt: amount, logoUri: z.string().nullable(),
}));

export const poolResponse = z.object({
  address: apiAddress, engine: engineName, token0: apiAddress, token1: apiAddress,
  asset0: tokenLabel.nullable(), asset1: tokenLabel.nullable(),
  reserve0: integerText, reserve1: integerText, feeBps: fixedDecimals, tvlUsd: amount,
  volume24hUsd: amount, fees24hUsd: amount, apr24h: amount, totalSupply: integerText,
  createdBlock: integerText, createdTx: z.string(), tickSpacing: fixedDecimals.nullable(),
  currentTick: z.number().int().nullable(), sqrtPriceX96: amount, activeLiquidity: amount,
});

export const poolsResponse = z.object({ items: z.array(poolResponse), offset: z.number().int(), total: z.number().int() });

export const candlesResponse = z.object({
  interval: candleInterval, items: z.array(z.object({
    bucketStart: integerText, open: integerText, high: integerText, low: integerText, close: integerText,
    volumeUsd: amount, feesUsd: amount, txCount: fixedDecimals,
  })),
});

export const activityResponse = z.object({
  items: z.array(z.object({
    kind: activityType, poolAddress: apiAddress, blockNumber: integerText, timestamp: integerText, txHash: hash,
    logIndex: fixedDecimals, amount0: integerText, amount1: integerText, valueUsd: amount,
    sender: apiAddress, recipient: apiAddress, owner: apiAddress,
  })),
  nextCursor: z.string().nullable(),
});

export const analyticsResponse = z.object({
  range: rangeName, scale: z.literal(18), tvlUsd: amount, volumeUsd: amount, feesUsd: amount,
  engineTvl: z.object({ v2: amount, cl: amount }), cumulativeFeesUsd: amount, swapCount: fixedDecimals, activePools: fixedDecimals,
  snapshots: z.array(z.object({ bucketStart: integerText, tvlUsd: amount, volumeUsd: amount, feesUsd: amount, txCount: fixedDecimals })),
  topPools: z.array(poolResponse),
  topTokens: tokensResponse,
});

export const positionsResponse = z.array(z.object({
  poolAddress: apiAddress, engine: engineName, owner: apiAddress, liquidity: integerText, entryUsd: amount,
  deposited0: amount, deposited1: amount, underlying0: integerText, underlying1: integerText,
  earnedFee0: integerText, earnedFee1: integerText,
  currentUsd: amount, holdUsd: amount, valueChangeVsHold: amount, entryPrice: amount,
  tokenId: amount, tickLower: z.number().int().nullable(), tickUpper: z.number().int().nullable(),
  collectedFee0: amount, collectedFee1: amount, pool: poolResponse,
}));
export type IndexedPosition = z.infer<typeof positionsResponse>[number];

export const ticksResponse = z.array(z.object({ tick: z.number().int(), grossLiquidity: integerText, netLiquidity: integerText }));
export const arbitrageStrategy = z.enum(["triangular", "v2_vs_cl"]);
export const arbitrageLeg = z.object({
  pool: apiAddress, engine: engineName, from: apiAddress, to: apiAddress, inputSymbol: z.string(), outputSymbol: z.string(),
  inputDecimals: fixedDecimals, outputDecimals: fixedDecimals,
  amountIn: integerText, amountOut: integerText, fee: integerText, reserveIn: integerText, reserveOut: integerText,
});
export const arbitrageResponse = z.array(z.object({
  id: z.string(), strategy: arbitrageStrategy, route: z.array(arbitrageLeg), optimalAmountIn: integerText, inputToken: apiAddress,
  blockNumber: integerText, detectedAt: integerText, grossProfitUsd: amount, swapFeesUsd: amount,
  estimatedGasUsd: amount, netProfitUsd: amount, spreadBps: z.number().int().nullable(), isProfitable: z.boolean(),
}));
