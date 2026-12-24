export const BPS = 10_000n;
export const V2_FEE_BPS = 30n;
export const MINIMUM_LIQUIDITY = 1_000n;

export type HopReserves = readonly [reserveIn: bigint, reserveOut: bigint];

export function quote(amount: bigint, reserveIn: bigint, reserveOut: bigint) {
  if (amount < 0n || reserveIn <= 0n || reserveOut <= 0n) throw new RangeError("Invalid pool quote");
  return amount * reserveOut / reserveIn;
}

export function getAmountOut(amount: bigint, reserveIn: bigint, reserveOut: bigint) {
  if (amount <= 0n || reserveIn <= 0n || reserveOut <= 0n) throw new RangeError("Invalid swap inputs");
  const net = amount * (BPS - V2_FEE_BPS);
  return net * reserveOut / (reserveIn * BPS + net);
}

export function getAmountIn(amount: bigint, reserveIn: bigint, reserveOut: bigint) {
  if (amount <= 0n || reserveIn <= 0n || amount >= reserveOut) throw new RangeError("Invalid swap output");
  return reserveIn * amount * BPS / ((reserveOut - amount) * (BPS - V2_FEE_BPS)) + 1n;
}

export function getAmountsOut(amount: bigint, reserves: readonly HopReserves[]) {
  const amounts = [amount];
  for (const [reserveIn, reserveOut] of reserves) {
    amount = amount > 0n ? getAmountOut(amount, reserveIn, reserveOut) : 0n;
    amounts.push(amount);
  }
  return amounts;
}

export function getAmountsIn(amount: bigint, reserves: readonly HopReserves[]) {
  const reversed = [amount];
  for (const [reserveIn, reserveOut] of [...reserves].reverse()) {
    amount = getAmountIn(amount, reserveIn, reserveOut);
    reversed.push(amount);
  }
  return reversed.reverse();
}

export function calculateMinimumReceived(amount: bigint, slippageBps: bigint) {
  if (amount < 0n || slippageBps < 0n || slippageBps > BPS) throw new RangeError("Invalid slippage");
  return amount * (BPS - slippageBps) / BPS;
}

export function calculatePriceImpactBps(amountIn: bigint, amountOut: bigint, reserves: readonly HopReserves[]) {
  let numerator = amountIn;
  let denominator = 1n;
  for (const [reserveIn, reserveOut] of reserves) {
    numerator *= reserveOut;
    denominator *= reserveIn;
  }
  if (numerator <= 0n || denominator <= 0n) return 0n;
  const expected = amountOut * denominator;
  return expected < numerator ? (numerator - expected) * BPS / numerator : 0n;
}

export function sqrtInteger(value: bigint): bigint {
  if (value < 0n) throw new RangeError("Square root of a negative amount");
  if (value < 2n) return value;
  let estimate = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  let next = (estimate + value / estimate) / 2n;
  while (next < estimate) {
    estimate = next;
    next = (estimate + value / estimate) / 2n;
  }
  return estimate;
}

export function pendingProtocolShares(supply: bigint, reserve0: bigint, reserve1: bigint, kLast: bigint) {
  if (kLast === 0n) return 0n;
  const previous = sqrtInteger(kLast);
  const current = sqrtInteger(reserve0 * reserve1);
  return current > previous ? supply * (current - previous) / (5n * current + previous) : 0n;
}

export function estimateLpTokensOut(amountA: bigint, amountB: bigint, reserveA: bigint, reserveB: bigint, supply: bigint) {
  if (amountA <= 0n || amountB <= 0n) return 0n;
  if (supply === 0n) {
    const initial = sqrtInteger(amountA * amountB);
    return initial > MINIMUM_LIQUIDITY ? initial - MINIMUM_LIQUIDITY : 0n;
  }
  if (reserveA <= 0n || reserveB <= 0n) return 0n;
  const sharesA = amountA * supply / reserveA;
  const sharesB = amountB * supply / reserveB;
  return sharesA < sharesB ? sharesA : sharesB;
}

export function estimateUnderlyingFromLp(shares: bigint, balance0: bigint, balance1: bigint, supply: bigint) {
  if (supply === 0n) return [0n, 0n] as const;
  return [shares * balance0 / supply, shares * balance1 / supply] as const;
}
