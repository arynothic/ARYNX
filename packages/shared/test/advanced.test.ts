import { describe, expect, test } from "bun:test";
import { optimalTwoV2, optimizeBounded, profitAfterGas } from "../src/math/arbitrage";
import {
  getAmountsForLiquidity, getLiquidityForAmounts, MAX_SQRT_RATIO, MAX_TICK, MIN_SQRT_RATIO, MIN_TICK,
  nearestUsableTick, PRICE_SCALE, Q96, sqrtRatioAtTick, tickAtSqrtRatio,
} from "../src/math/cl";
import { fullRangeLoss, simulateLoss } from "../src/math/il";
import { getAmountsOut } from "../src/math/v2";

describe("concentrated liquidity", () => {
  test("matches the Q64.96 extrema and the Foundry tick-zero vector", () => {
    expect(sqrtRatioAtTick(MIN_TICK)).toBe(MIN_SQRT_RATIO);
    expect(sqrtRatioAtTick(MAX_TICK)).toBe(MAX_SQRT_RATIO);
    expect(sqrtRatioAtTick(0)).toBe(Q96);
    expect(sqrtRatioAtTick(1)).toBe(79_232_123_823_359_799_118_286_999_568n);
    for (const tick of [MIN_TICK, -80_001, -1, 0, 1, 60, 124_350, MAX_TICK]) {
      expect(tickAtSqrtRatio(sqrtRatioAtTick(tick))).toBe(tick);
    }
    expect(nearestUsableTick(MIN_TICK, 60)).toBe(-887_220);
    expect(nearestUsableTick(MAX_TICK, 200)).toBe(887_200);
  });

  test("requires at least as much to mint as the same liquidity can return", () => {
    const low = sqrtRatioAtTick(-1_200);
    const high = sqrtRatioAtTick(1_200);
    for (const price of [low - 1n, Q96, high + 1n]) {
      const liquidity = getLiquidityForAmounts(price, low, high, 10n ** 18n, 10n ** 18n);
      const deposited = getAmountsForLiquidity(price, low, high, liquidity, true);
      const redeemed = getAmountsForLiquidity(price, low, high, liquidity);
      expect(liquidity).toBeGreaterThan(0n);
      for (const i of [0, 1] as const) {
        expect(deposited[i]).toBeLessThanOrEqual(10n ** 18n);
        expect(deposited[i] - redeemed[i]).toBeGreaterThanOrEqual(0n);
        expect(deposited[i] - redeemed[i]).toBeLessThanOrEqual(1n);
      }
    }
  });
});

describe("impermanent loss", () => {
  test("full-range loss is nonpositive and symmetric around the entry price", () => {
    const scale = PRICE_SCALE;
    for (const [ratio, ppm] of [
      [scale / 100n, -801_980n], [scale / 2n, -57_190n], [scale, 0n], [2n * scale, -57_190n],
      [10n * scale, -425_040n],
    ] as const) {
      expect(fullRangeLoss(ratio) / 10n ** 12n).toBe(ppm);
    }
  });

  test("CL accounts for both single-sided regimes and earns back loss at the break-even APR", () => {
    const scale = PRICE_SCALE;
    const start = { budget: 1000n * scale, entry: scale, lower: scale / 2n, upper: 2n * scale, feeApr: 0n, days: 90n };
    const bottom = simulateLoss({ ...start, target: scale / 4n });
    const inside = simulateLoss({ ...start, target: 3n * scale / 2n });
    const top = simulateLoss({ ...start, target: 4n * scale });
    expect(bottom.end1).toBe(0n);
    expect(inside.end0).toBeGreaterThan(0n);
    expect(inside.end1).toBeGreaterThan(0n);
    expect(top.end0).toBe(0n);
    expect(inside.efficiency).toBeGreaterThan(scale);
    const adjusted = simulateLoss({ ...start, target: 4n * scale, feeApr: top.breakEvenApr });
    expect(adjusted.holdValue - adjusted.net).toBeLessThan(1_000n);
  });
});

describe("arbitrage sizing", () => {
  test("closed-form V2 and bounded integer search agree within rounding", async () => {
    const reserves = [[1_000_000n, 2_000_000n], [1_000_000n, 1_000_000n]] as const;
    const profit = async (amount: bigint) => (getAmountsOut(amount, reserves).at(-1) ?? 0n) - amount;
    const bounded = await optimizeBounded(300_000n, profit);
    const closed = optimalTwoV2(reserves[0], reserves[1]);
    expect(closed).toBeGreaterThan(0n);
    expect(bounded.profit - await profit(closed)).toBeLessThanOrEqual(2n);
    expect(await profit(closed)).toBeGreaterThan(0n);
  });

  test("gross-positive spread can be unprofitable after swap fees and gas", () => {
    const gross = 100n;
    const fees = 72n;
    expect(profitAfterGas(gross - fees, 30n)).toBe(-2n);
    expect(profitAfterGas(gross - fees, 20n)).toBe(8n);
  });
});
