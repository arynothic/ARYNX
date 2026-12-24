import assert from "node:assert/strict";
import { test } from "node:test";
import type { pools, tokens } from "@arynx/db/schema";
import { derivePrices, PRICE_SCALE, priceRatio, valueOf } from "../src/worker/pricing";

type Token = typeof tokens.$inferSelect;
type Pool = typeof pools.$inferSelect;

function token(address: string, decimals: number): Token {
  return { address, decimals, chainId: 31337, symbol: address, name: address, isUsdAnchor: address === "usd",
    priceUsd: null, priceUpdatedAt: null, logoUri: null };
}

function pool(address: string, token0: string, token1: string, reserve0: string, reserve1: string): Pool {
  return { address, token0, token1, reserve0, reserve1, chainId: 31337, engine: "v2", totalSupply: "1000", feeBps: 30,
    createdBlock: 1n, createdTx: "test", sqrtPriceX96: null, tickSpacing: null, currentTick: null, activeLiquidity: null,
    tvlUsd: null, volume24hUsd: null, fees24hUsd: null, apr24h: null };
}

test("uses the deepest USD anchor market and prices at most two hops", () => {
  const tokenMap = new Map([token("usd", 6), token("eth", 18), token("btc", 8), token("other", 18)]
    .map((row) => [row.address, row]));
  const pools = [
    pool("shallow", "usd", "eth", "1000000000", "1000000000000000000"),
    pool("deep", "usd", "eth", "300000000000", "100000000000000000000"),
    pool("second", "eth", "btc", "20000000000000000000", "100000000"),
    pool("third", "btc", "other", "100000000", "100000000000000000000"),
  ];
  const result = derivePrices("usd", tokenMap, pools);
  assert.equal(result.get("eth"), 3_000n * PRICE_SCALE);
  assert.equal(result.get("btc"), 60_000n * PRICE_SCALE);
  assert.equal(result.get("other"), undefined);
  assert.equal(valueOf(1_234_567n, tokenMap.get("usd"), result.get("usd")), 1_234_567n * 10n ** 12n);
  assert.equal(valueOf(1n, tokenMap.get("other"), result.get("other")), null);
  assert.equal(priceRatio(100n * 10n ** 18n, 300_000n * 10n ** 6n, tokenMap.get("eth"), tokenMap.get("usd")),
    3_000n * PRICE_SCALE);
});
