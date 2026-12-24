import { BPS, V2_FEE_BPS, sqrtInteger } from "./v2";
import type { HopReserves } from "./v2";

export function optimalTwoV2(first: HopReserves, second: HopReserves) {
  const [[x, y], [u, v]] = [first, second];
  if (x <= 0n || y <= 0n || u <= 0n || v <= 0n) return 0n;
  const net = BPS - V2_FEE_BPS;
  const coefficient = net * net * y * v;
  const denominator = BPS * BPS * x * u;
  const slope = BPS * net * u + net * net * y;
  const root = sqrtInteger(coefficient * denominator);
  return root > denominator ? (root - denominator) / slope : 0n;
}

export async function optimizeBounded(maximum: bigint, profitAt: (amount: bigint) => Promise<bigint>) {
  let low = 1n;
  let high = maximum;
  let best = { amount: 0n, profit: 0n };

  async function consider(amount: bigint) {
    if (amount <= 0n || amount > maximum) return 0n;
    const profit = await profitAt(amount);
    if (profit > best.profit) best = { amount, profit };
    return profit;
  }

  for (let iteration = 0; iteration < 36 && high - low > 8n; iteration++) {
    const span = (high - low) / 3n;
    const a = low + span;
    const b = high - span;
    const [pa, pb] = await Promise.all([consider(a), consider(b)]);
    if (pa < pb) low = a + 1n;
    else high = b - 1n;
  }
  if (high - low <= 8n) {
    for (let candidate = low; candidate <= high; candidate++) await consider(candidate);
  } else {
    await Promise.all([consider(low), consider(high), consider((low + high) / 2n)]);
  }
  return best;
}

export function profitAfterGas(afterFees: bigint, gasCost: bigint) {
  return afterFees - gasCost;
}
