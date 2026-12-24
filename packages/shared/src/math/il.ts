import { PRICE_SCALE, capitalEfficiencyMultiplier, getAmountsForLiquidity, priceToSqrtX96 } from "./cl";
import { sqrtInteger } from "./v2";

export function fullRangeLoss(ratio: bigint) {
  if (ratio <= 0n) throw new RangeError("Price ratio must be positive");
  return 2n * sqrtInteger(ratio * PRICE_SCALE) * PRICE_SCALE / (PRICE_SCALE + ratio) - PRICE_SCALE;
}

export function simulateLoss(input: {
  budget: bigint; entry: bigint; target: bigint; lower?: bigint; upper?: bigint; feeApr: bigint; days: bigint;
}) {
  const { budget, entry, target, lower, upper, feeApr, days } = input;
  if (budget <= 0n || entry <= 0n || target <= 0n || days < 0n || feeApr < 0n) throw new RangeError("Invalid loss scenario");
  if ((lower === undefined) !== (upper === undefined) || (lower !== undefined && upper !== undefined && lower >= upper)) {
    throw new RangeError("Invalid concentration range");
  }

  let entry0 = budget * PRICE_SCALE / (2n * entry);
  let entry1 = budget - entry0 * entry / PRICE_SCALE;
  let end0 = budget * PRICE_SCALE / (2n * sqrtInteger(entry * target));
  let end1 = end0 * target / PRICE_SCALE;
  let efficiency = PRICE_SCALE;

  if (lower !== undefined && upper !== undefined) {
    const initial = priceToSqrtX96(entry);
    const final = priceToSqrtX96(target);
    const low = priceToSqrtX96(lower);
    const high = priceToSqrtX96(upper);
    const unit = 10n ** 24n;
    const [initial0, initial1] = getAmountsForLiquidity(initial, low, high, unit);
    const startingValue = initial0 * entry / PRICE_SCALE + initial1;
    if (startingValue === 0n) throw new RangeError("Initial range value is too small");
    const liquidity = budget * unit / startingValue;
    [entry0, entry1] = getAmountsForLiquidity(initial, low, high, liquidity);
    [end0, end1] = getAmountsForLiquidity(final, low, high, liquidity);
    efficiency = capitalEfficiencyMultiplier(initial, low, high);
  }

  const holdValue = entry0 * target / PRICE_SCALE + entry1;
  const lpValue = end0 * target / PRICE_SCALE + end1;
  const difference = lpValue - holdValue;
  const fees = budget * feeApr * days / (PRICE_SCALE * 365n);
  const breakEvenApr = days > 0n && difference < 0n ? -difference * 365n * PRICE_SCALE / (budget * days) : 0n;
  return { entry0, entry1, end0, end1, holdValue, lpValue, difference, fees, net: lpValue + fees, breakEvenApr,
    efficiency, loss: holdValue === 0n ? 0n : difference * PRICE_SCALE / holdValue };
}
