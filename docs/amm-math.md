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
