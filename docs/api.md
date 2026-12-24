# ArynX indexer API

The API serves indexed chain events. Wallet actions use the configured chain RPC. Configure `WEB_ORIGIN` to the exact frontend origin that can read the API from a browser.

Amounts, block numbers, and Unix timestamps that use arbitrary-precision integers are strings in JSON. ERC-20 amounts use each asset's raw units. USD and price fields use 18 decimal places. A null USD value means the indexer could not derive a price from the configured anchor. ArynX uses tUSDC as a testnet USD anchor and prices other assets through up to two V2 pools.

| Endpoint | Query parameters and result |
| --- | --- |
| `GET /api/health` | Chain ID, database status, latest RPC block, indexed block, lag, and readiness. `GET /ready` returns HTTP 503 while indexing is behind. |
| `GET /api/tokens` | Indexed token metadata, raw-unit decimals, latest derived USD price, and price timestamp. |
| `GET /api/pools` | `engine`, `search`, `sort` (`tvl`, `volume`, `fees`, `apr`, or `created`), `order`, `limit`, and `offset`. |
| `GET /api/pools/:address` | Pool addresses, token metadata, reserves, LP supply, fee tier, and latest USD metrics. |
| `GET /api/pools/:address/candles` | `interval` (`1m`, `5m`, `15m`, `1h`, `4h`, or `1d`), `from`, `to`, and `limit`. OHLC uses token 1 per token 0 with 18 decimal places. Volume and fees use testnet USD. |
| `GET /api/pools/:address/history` | Pool activity by `type`, block cursor, and Unix time range. Same format as the transaction feed. |
| `GET /api/analytics/overview` | `range` (`24h`, `7d`, `30d`, or `all`). Totals, stored time buckets, and priced pools and assets. Swap counts are pool-level events, so a multi-hop trade can count once per pool. |
| `GET /api/positions/:wallet` | Active positions, deposit cost, estimated pool-share fees, and current value compared with holding the deposited tokens. This comparison includes fees held in the pool. |
| `GET /api/transactions` | `type` (`swap`, `mint`, `burn`, `collect`, or `all`), `wallet`, `pool`, `token`, `from`, `to`, `limit`, and `cursor`. Pass the returned `nextCursor` unchanged to fetch the next page. |
| `GET /api/stream` | Server-sent events for batches with activity and reorgs, plus connection and heartbeat events. Clients refetch authoritative data on a notification. |

A swap's signed amounts measure flows into each pool. Liquidity event amounts are positive deltas and the event type indicates deposit or withdrawal. HTTP 400 means a query or address is invalid, HTTP 429 includes a retry interval, and HTTP 503 indicates a service or readiness failure. Error bodies have the shape `{"error":{"code":"invalid_query"}}`.

Pool pricing uses reserve ratios and full token decimal precision. Available USD aggregation sums the priced portion of activity. Candles and snapshots contain observed buckets. Gaps indicate that no qualifying events were observed in those buckets.

## Concentrated pools and spread estimates

`GET /api/pools/:address/ticks` returns initialized tick boundaries in ascending order. Each row has `tick`, `grossLiquidity`, and signed `netLiquidity`. Sum `netLiquidity` from the lowest tick upward to obtain the active liquidity for each interval. The pool detail also returns `sqrtPriceX96`, `currentTick`, and `activeLiquidity`. Position rows can include an ERC-721 `tokenId`, lower and upper tick, and the pool's token metadata. Collect operations can return both accrued fees and previously withdrawn principal.

`GET /api/arbitrage/opportunities?strategy=v2_vs_cl&onlyProfitable=true&minProfitUsd=1.50` returns read-only observations. Omit `strategy` to include triangular cycles. Each route includes input and output amounts and the reserves used for every leg. USD fields are integer strings scaled to 18 places. `estimatedGasUsd` and `netProfitUsd` can be null when the gas asset has no USD price. The live stream sends an `arbitrage` event after new observations commit.
