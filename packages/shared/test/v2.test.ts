import assert from "node:assert/strict";
import { test } from "node:test";
import { displayAmount, parseTokenAmount } from "../src/amounts";
import {
  calculateMinimumReceived, calculatePriceImpactBps, estimateLpTokensOut, estimateUnderlyingFromLp,
  getAmountIn, getAmountOut, getAmountsIn, getAmountsOut, pendingProtocolShares, sqrtInteger,
} from "../src/math/v2";

test("matches the V2 pair unit test quote and fee", () => {
  assert.equal(getAmountOut(50_000n, 1_000_000n, 2_000_000n), 94_965n);
  assert.equal(getAmountIn(94_965n, 1_000_000n, 2_000_000n), 50_000n);
  assert.equal(calculateMinimumReceived(94_965n, 50n), 94_490n);
  assert.equal(calculatePriceImpactBps(50_000n, 94_965n, [[1_000_000n, 2_000_000n]]), 503n);
});

test("routes exact amounts across 6, 8, and 18 decimals", () => {
  const reserves = [[1_000_000n * 10n ** 6n, 20n * 10n ** 8n], [20n * 10n ** 8n, 400n * 10n ** 18n]] as const;
  const amounts = getAmountsOut(15_000n * 10n ** 6n, reserves);
  assert.equal(amounts[1], 29_469_286n);
  assert.equal(amounts[2], 5_791_101_800_249_476_650n);
  assert.equal(getAmountsIn(5n * 10n ** 18n, reserves)[0], 12_898_281_229n);
});

test("matches initial mint, proportional mint, burn, and protocol fee snapshots", () => {
  assert.equal(estimateLpTokensOut(1_000_000n, 4_000_000n, 0n, 0n, 0n), 1_999_000n);
  assert.equal(estimateLpTokensOut(100_000n, 400_000n, 1_000_000n, 4_000_000n, 2_000_000n), 200_000n);
  assert.deepEqual(estimateUnderlyingFromLp(100_000n, 1_100_000n, 4_400_000n, 2_200_000n), [50_000n, 200_000n]);
  assert.equal(pendingProtocolShares(1_000_000n, 1_060_000n, 1_060_000n, 1_000_000n ** 2n), 9_523n);
  assert.equal(sqrtInteger((1n << 224n) - 1n), (1n << 112n) - 1n);
});

test("parses exact raw units and rejects precision loss, negatives, and overflow", () => {
  assert.equal(parseTokenAmount("2000.000001", 6), 2_000_000_001n);
  assert.equal(parseTokenAmount("0.1", 8), 10_000_000n);
  assert.equal(parseTokenAmount("1.0000001", 6), undefined);
  assert.equal(parseTokenAmount("-1", 18), undefined);
  assert.equal(parseTokenAmount((1n << 256n).toString(), 0), undefined);
  assert.equal(displayAmount(2_000_000_001n, 6), "2,000.000001");
});
