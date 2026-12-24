# ArynX AMM math

## V2 swaps

A V2 pair holds reserves `x` and `y` in raw token units. It identifies the input from the actual token balance after the output transfer. With a 30 basis point fee, a trader who sends `dx` units can receive up to:

```text
dy = floor(dx × 9970 × y / (x × 10000 + dx × 9970))
```

For example, a swap of `50,000` raw units into reserves of `1,000,000` and `2,000,000` returns `94,965` raw units. The pair checks the product after subtracting the scaled fee from each input balance. Sending one more output unit fails that check. The actual reserves include the fees and become `1,050,000` and `1,905,035`. Display prices account for the decimals of both assets. [V2 swap fees](https://developers.uniswap.org/docs/get-started/concepts/fees)

For an exact output, the router works backward from `dy` and computes `floor(x × dy × 10000 / ((y - dy) × 9970)) + 1`. On a multi-hop path the output of each pool becomes the input of the next. Exact input quotes start at the first pool and exact output quotes start at the last. Each pool occurs once in a path so the router can price each hop using that pool's current reserves.

## Liquidity and fees

The first deposit issues `floor(sqrt(dx × dy))` shares. It locks the first `1,000` raw shares at `0x000000000000000000000000000000000000dEaD`. A later deposit gets the smaller of `floor(dx × supply / x)` and `floor(dy × supply / y)`. Burning shares returns the holder's portion of the current token balances. This includes trade fees and rounds each output down to a whole raw unit.

If the factory has a fee recipient, the pair compares the current `sqrt(k)` with the value saved at the previous mint or burn. For positive growth it mints `floor(supply × (root - previousRoot) / (5 × root + previousRoot))` protocol shares. That formula allocates one sixth of the root growth. It shares growth from reserve changes including any donations incorporated through `sync`. [V2 liquidity and fees](https://developers.uniswap.org/docs/protocols/v2/concepts/pools)

The stateful Foundry suite mixes deposits, swaps, burns, and LP transfers between two accounts. It checks that a swap never decreases the raw reserve product, that the tracked shares plus the locked balance equal the supply, and that token balances cover the published reserves. After each sequence it consolidates circulating dust shares and redeems the remaining position through the router. Integer division rounds each redeemed asset down by less than one raw unit per burn. Protocol fee minting and independent provider withdrawals are exercised in the lifecycle unit test.

## Time-weighted price

Each reserve update adds the previous reserve ratio multiplied by elapsed seconds to its cumulative price. The ratio uses UQ112x112 fixed-point arithmetic. At reserves `1,000,000` and `2,000,000`, ten seconds contributes `20 × 2^112` to the price of token 0 in token 1. Updates in the same block add zero. A reader computes the average price by subtracting two cumulative snapshots and dividing by elapsed seconds. The 32-bit clock and 256-bit accumulators wrap intentionally, so readers take differences modulo those widths. [V2 oracle design](https://developers.uniswap.org/docs/protocols/v2/concepts/oracles)

## Concentrated liquidity

For a position between square-root prices `a` and `b` and current square-root price `s`, liquidity `L` represents `L × (1/s − 1/b)` units of token0 and `L × (s − a)` units of token1 while the price is inside. Clamp `s` to `[a,b]` to get the amounts outside the range. With `a = 1`, `b = 2`, `s = 1.5`, and `L = 120`, the position holds 20 token0 and 60 token1. At or below `a` it holds 60 token0. At or above `b` it holds 120 token1.

The pool stores each square root scaled by `2^96`. Tick `i` represents a raw token1/token0 price of about `1.0001^i`. Human-unit price also multiplies by `10^(decimals0 − decimals1)`. Minted principal rounds up, and redeemed principal and swap outputs round down. The fee is rounded up on the input side. Crossing a lower tick activates its net liquidity in the increasing-price direction. The inverse direction negates that change.

Each step adds `fee × 2^128 / activeLiquidity` to the input token's global fee accumulator. A tick stores the growth outside its boundary. Crossing flips outside growth by subtracting the old value from current global growth. Growth inside a range is global growth less the growth below and above it. A position checkpoints the change in inside growth times its liquidity, so a swap never loops over LPs.

## Impermanent loss and fee-adjusted scenarios

For a full-range position and price ratio `r`, the value relative to holding the entry tokens is `2√r / (1 + r) − 1`. At twice the entry price that is about −5.72%. A CL position uses the three token-balance regimes above to value the actual range and compares that with its starting token mix held to the target price. The calculator projects simple fee income as `starting value × APR × days / 365`. Break-even APR is `loss value × 365 / (starting value × days)` for a positive loss and holding period. Output is a scenario based on the inputs.

## Read-only route comparison

A route cycles back to the input token. Each V2 leg uses the constant-product quote, and each CL leg calls the pool's exact-input quote at the indexed block. Quotes with a partially filled CL leg are excluded. A bounded search tries inputs up to one third of the first pool's input reserve. Executable output minus input already reflects the swap fees. Gross USD adds those fee costs back for display, and net USD subtracts estimated gas from the executable result. For example, $12 gross less $7 in swap fees leaves $5 before gas. An estimated gas cost of $6 means a −$1 net observation.
