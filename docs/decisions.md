# Architecture decisions

## Phase 1

### Use Bun for the application runtime and pnpm for dependencies

Bun runs the Next.js development and start commands. The production build uses Webpack on Node because Turbopack could not open its CSS worker socket in the gate environment. The indexer will also use Bun. pnpm links the workspace packages and locks a single dependency graph so the frontend and indexer can import the same ABI and math. The lockfile pins the exact graph. Two targeted overrides resolve React 19 and Zod 4 peer mismatches in the wallet dependency tree while keeping strict peer validation enabled. [Bun's Next.js integration](https://bun.com/guides/ecosystem/nextjs)

### Keep wallet connections usable without a WalletConnect project ID

RainbowKit 2.2.11 expects wagmi 2 and viem 2, so the web manifest selects wagmi 2.19.5 and viem 2.58.13. With a project ID, the wallet picker supports MetaMask, injected providers, and WalletConnect. Without a project ID, wagmi uses injected providers and the UI explains why WalletConnect is unavailable. No app server stores users' keys. [RainbowKit compatibility and migration](https://rainbowkit.com/en-US/docs/migration-guide)

### Reuse ERC-20 behavior and centralize test issuance

The contracts use OpenZeppelin's ERC-20 implementation for transfer, allowance, and balance bookkeeping. Faucet-created tokens have a single immutable minter. The faucet enforces the asset amount and cooldown on chain, accepts Anvil and Base Sepolia chain IDs, and assigns initial liquidity inventory only to the explicit Anvil seed recipient. The local deploy script rejects other chain IDs. [OpenZeppelin ERC-20 guide](https://docs.openzeppelin.com/contracts/5.x/erc20)

### Compile the ABI from the code that deploys

Solidity is pinned to 0.8.28 and the EVM target to Cancun. Compiler artifacts are the source for generated ABI constants. Typed ABI imports allow viem to catch mismatched arguments at compile time. Generating them requires an actual Foundry build.

### Use a custom indexer in Phase 6

A viem worker can read the same logs on Anvil and Base Sepolia through standard RPC. PostgreSQL supports atomic writes of event batches and cursors and can serve aggregated historical queries. The project takes on responsibility for polling, rate limits, chain reorganizations, and DB schema migrations. Phase 1 adds the Compose service and package boundaries. The worker and tables are planned for Phase 6.

## Phase 2

### Keep settlement in a small, deterministic pair contract

The factory sorts token addresses and uses the sorted pair as the CREATE2 salt. A pair holds its own balances and verifies the invariant after token transfers. The router will compose transfers and pair calls in a single transaction. Anyone can call `skim` to collect excess balances, so a standalone transfer to a pair should be treated as a donation. [Uniswap V2 pool design](https://developers.uniswap.org/docs/protocols/v2/concepts/pools)

### Use a fixed trade fee and opt-in protocol fee

Swaps pay 30 basis points into pool balances. The factory starts with protocol fees disabled. The fee setter can set a recipient to collect a share of liquidity growth and can hand its role to a successor who explicitly accepts. The pair mints any protocol shares at the next mint or burn and uses an OpenZeppelin reentrancy guard for state-changing pool operations. `SafeERC20` accepts legacy tokens whose transfer functions have no return value. [V2 fee design](https://developers.uniswap.org/docs/get-started/concepts/fees), [OpenZeppelin SafeERC20](https://docs.openzeppelin.com/contracts/5.x/api/token/erc20#SafeERC20)

## Phase 3

### Keep execution atomic in the router

The router uses factory addresses and reads the reserves to quote each hop. It checks the deadline and the trader's minimum output or maximum input in the same transaction as settlement. It creates missing pools during an initial deposit, chooses proportional amounts for existing pools, and refunds unused ETH. The WETH contract handles wrapping and unwrapping. The quote and liquidity minima assume standard token balance behavior, including legacy tokens with no return value. Transfer-tax and rebasing tokens require separate quote and accounting rules.

## Phase 4

### Exercise complete withdrawal after stateful trading

Foundry runs 256 sequences of 128 calls through a bounded handler with two funded providers. Unexpected handler reverts fail the run. The final withdrawal consolidates dust shares first so the test exercises settlement of the entire circulating supply. A separate lifecycle test verifies fees earned by trading and the optional protocol fee distribution. Regenerate the gas report from `packages/contracts` with `forge snapshot --root . --fuzz-seed 0x4152594e58`.

## Phase 5

### Read the trading state directly from the chain

The swap form prices candidate routes from real pair reserves and verifies the selected quote with the router at the same block. Each query key includes its input amount, route, and block, and the form only enables execution for the current input. The browser uses `bigint` for amounts, including the allowance and slippage floor. The history view reads a recent RPC window until the indexer provides historical data.

### Generate demo activity through the router

Deploy the demo contracts with Foundry, then run `SeedDemo.s.sol` to fund six pools and send trades. The seed skips pools that already have liquidity when retried. The export script reads successful Foundry receipts to produce the configured addresses and factory block for that chain.

## Phase 6

### Persist raw chain events with their projection

Bun's PostgreSQL connection driver serves the Drizzle database layer. The worker saves each block batch, its raw event journal, derived records, and a cursor in one transaction. On a reorg it removes the orphaned journal suffix and rebuilds the chain's derived data against the remaining history. The current replay cost grows with indexed events. The integration test compares that rebuild to indexing the replacement history into a new database. [Drizzle PostgreSQL drivers](https://orm.drizzle.team/docs/get-started-postgresql)

### Use anchored testnet prices and preserve gaps

The indexer values tUSDC at one testnet dollar and chooses deep, available liquidity paths for other assets within two hops. Amounts and unit prices remain exact integers until the frontend hands normalized values to the chart renderer. Pool snapshots and candles reflect indexed activity. A live notification tells the frontend to refresh, and polling takes over if the stream disconnects. [Hono streaming](https://hono.dev/docs/helpers/streaming), [TradingView Lightweight Charts](https://tradingview.github.io/lightweight-charts/docs/series-types)

## Phase 8

### Keep concentrated liquidity isolated

The CL factory creates pools with independently configured fee tiers. Each NFT owns its core pool position through an isolated vault. The vault costs one deployment per NFT and lets the pool reuse its existing owner-and-range accounting even when two NFTs choose the same range. The CL pool uses a tick bitmap and Q64.96 square-root prices. Quote and execution use the same step calculation.

### Separate indexed estimates from settlement

PostgreSQL records range changes, NFT ownership, asset flow, and the active tick. The browser reads fee and principal entitlement directly from the manager for an owned NFT. Reserves in the CL index are cash flows from pool events. The direct explorer reads ERC-20 balances, which can also include unsolicited transfers. A withdraw and its later collect can therefore be tracked independently.

### Monitor route spreads from a consistent snapshot

The monitor starts from an indexed, canonical snapshot under the same chain advisory lock as the worker. RPC CL legs run at the captured block. The insert rechecks the block hash before persisting, and a reorg removes orphaned opportunities. Candidate search and per-hop gas are bounded estimates. The API exposes absent gas or prices as missing and requires a positive gas-adjusted result to label an observation profitable.
