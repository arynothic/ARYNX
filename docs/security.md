# Security review

ArynX is unaudited portfolio software for local and public testnets. It should only be used with test assets. The wallet authorizes and submits transactions. The router enforces user-specified limits. Pair balances and reserves are authoritative for settlement. The indexer provides a derived view that may lag the chain.

## Review scope

Phase 7 covered the V2 factory, pair, router, faucet, and native-wrapping path, plus the PostgreSQL writer, API, and wallet interface. The Base Sepolia deployment was simulated on a fork. Slither was unavailable, so this review used the checklist below and the Foundry, PostgreSQL, and browser suites.

| Area | Controls and remaining limitations |
| --- | --- |
| Reentrancy and token interactions | Pair and router state-changing paths use reentrancy guards. Wrapped ETH burns before sending native currency and reverts the burn if delivery fails. The pair verifies reserve-adjusted balances after transfers. |
| Callbacks and atomic execution | The V2 pair uses transfer-based settlement. Pair inputs and LP shares should reach the pool in the same transaction as the router call. Separate prefunding is exposed to public pair entry points such as `skim`. |
| Rounding and arithmetic | Reserves fit in 112 bits. Fee-adjusted products stay within 256 bits at that width. Mint and burn round down and exact-output quoting rounds the required input up. The test suite covers clock rollover in the V2 accumulators. |
| Transaction ordering | Explicit deadlines and minimum outputs or maximum inputs bound a user's exposure to price movement. A valid transaction can still be reordered or front-run within its allowed price limits. |
| ERC-20 behavior | Amounts stay in raw integer units. Quotes and settlement assume standard token balances. SafeERC20 accepts transfers that return no value. Transfer-tax and rebasing assets require different routing and accounting. Custom token addresses are user-controlled and should be verified before use. |
| Fee governance | The factory starts with protocol fees disabled. A successor must accept the fee-setting role. Operators should verify the fee recipient and handoff addresses before broadcasting. |
| Database integrity | Writes commit raw events, derived data, and the cursor atomically. A uniqueness key prevents duplicate events from inflating totals. Reorg tests compare the rollback and replay with a fresh projection of the replacement chain. |
| API request handling | Addresses, cursors, limits, dates, and filters are validated. Queries bind user inputs. The API allows a configured browser origin and limits request and stream counts. Deploy behind a reverse proxy for shared rate limits across instances. |
| RPC failures and stale data | The worker retries transient reads, splits oversized log ranges, and verifies block linkage. Readiness exposes lag, and the browser falls back from SSE to polling. Indexing and charts can remain behind during outages. |
| Price assumptions | The testnet USD quote derives from tUSDC and the available pools. A pool ratio and a short TWAP can move sharply in thin pools. Analytics and fee estimates are suitable for demonstration and should not drive liquidation, settlement, or trading decisions. |

## Checks

- `forge build --sizes` measured runtime sizes of 9,821 bytes for the V2 factory, 7,355 for the pair, and 9,090 for the router.
- `forge test` covers mixed-decimal swaps, input and output limits, wrapped ETH settlement, fees, full LP redemption, and stateful reserve checks.
- `forge snapshot --check --fuzz-seed 0x4152594e58` compares the measured contract suite with the committed gas baseline.
- The indexer integration gate uses temporary PostgreSQL databases and an isolated Anvil process. It checks exact table rows after duplicate delivery and real chain replacement.
- Playwright tests the wallet interface with an isolated browser and a test provider backed by loopback Anvil. Indexed pages use the live database and the test provider submits real EVM transactions.

[Solidity security considerations](https://docs.soliditylang.org/en/latest/security-considerations.html), [OpenZeppelin SafeERC20](https://docs.openzeppelin.com/contracts/5.x/api/token/erc20#SafeERC20)

## Concentrated-liquidity boundaries

The CL pool locks state-changing calls across ERC-20 transfers, requires exact input funding, rounds settlement in favor of the pool, and checks minimum output and price limits. NFT operations check ownership or approval, and the manager checks the pool against its factory before minting. Each vault can act only on its assigned pool and tick range at the manager's direction. LP growth arithmetic wraps at 256 bits and pool accounting uses differences between checkpoints.

The UI compares V2 routes of up to three hops with direct CL swaps. The arbitrage monitor scans indexed V2 triangles and pairs with a CL venue. It uses a bounded search and a configured per-hop gas estimate. The Base execution-gas estimate excludes a separate L1 data-fee quote. These observations, and the pool-derived tUSDC pricing used to express them, can change between blocks.
