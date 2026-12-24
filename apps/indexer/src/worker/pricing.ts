import type { pools, tokens } from "@arynx/db/schema";

export const PRICE_SCALE = 10n ** 18n;
type Pool = typeof pools.$inferSelect;
type Token = typeof tokens.$inferSelect;

export function valueOf(amount: bigint, token: Token | undefined, price: bigint | undefined) {
  if (amount === 0n) return 0n;
  return token && price !== undefined ? amount * price / 10n ** BigInt(token.decimals) : null;
}

export function priceRatio(amount0: bigint, amount1: bigint, token0?: Token, token1?: Token): bigint | null {
  if (!token0 || !token1 || amount0 === 0n) return null;
  return amount1 * 10n ** BigInt(token0.decimals) * PRICE_SCALE / (amount0 * 10n ** BigInt(token1.decimals));
}

export function derivePrices(anchor: string, tokenMap: Map<string, Token>, pairs: Iterable<Pool>) {
  const markets = [...pairs].filter((pair) => pair.engine === "v2").sort((a, b) => a.address.localeCompare(b.address));
  const result = new Map<string, bigint>([[anchor, PRICE_SCALE]]);
  let frontier = new Map<string, { price: bigint; depth: bigint | null }>([[anchor, { price: PRICE_SCALE, depth: null }]]);

  for (let hop = 0; hop < 2; hop++) {
    const next = new Map<string, { price: bigint; depth: bigint }>();
    function candidate(from: string, to: string, reserveFrom: bigint, reserveTo: bigint) {
      const source = frontier.get(from);
      const input = tokenMap.get(from);
      const output = tokenMap.get(to);
      if (result.has(to) || !source || !input || !output || reserveFrom === 0n || reserveTo === 0n) return;
      const dollarDepth = valueOf(reserveFrom, input, source.price);
      if (dollarDepth === null || dollarDepth === 0n) return;
      const depth = source.depth === null || dollarDepth < source.depth ? dollarDepth : source.depth;
      if ((next.get(to)?.depth ?? 0n) >= depth) return;
      const price = source.price * reserveFrom * 10n ** BigInt(output.decimals) /
        (reserveTo * 10n ** BigInt(input.decimals));
      if (price > 0n) next.set(to, { price, depth });
    }
    for (const pair of markets) {
      const reserve0 = BigInt(pair.reserve0);
      const reserve1 = BigInt(pair.reserve1);
      candidate(pair.token0, pair.token1, reserve0, reserve1);
      candidate(pair.token1, pair.token0, reserve1, reserve0);
    }
    for (const [address, quote] of next) result.set(address, quote.price);
    frontier = next;
  }
  return result;
}

export function addKnown(a: bigint | null, b: bigint | null) {
  return a === null || b === null ? null : a + b;
}
