# ArynX architecture

ArynX has two paths through the application. The transaction path lets a user perform an action on Ethereum using their own wallet. The analytics path reads Ethereum events and makes their history easy to query. Ethereum is authoritative for balances, quotes, and settlement. PostgreSQL is a derived store for queries about activity over time.

## Phase 1 foundation

The first phase builds the transaction path through a wallet-connected faucet on Anvil. The Compose configuration adds a local PostgreSQL service for the indexer planned in Phase 6.

```mermaid
flowchart LR
    Browser["Next.js faucet page"]
    Wallet["User's wallet"]
    RPC["Anvil RPC"]
    Faucet["TestFaucet"]
    Assets["Test ERC-20 contracts"]
    Browser -->|"Read assets, balances, and cooldown"| RPC
    Browser -->|"Request a claim"| Wallet
    Wallet -->|"Sign and submit transaction"| RPC
    RPC --> Faucet
    Faucet -->|"Mint the configured amount"| Assets
```

| Package | Purpose |
| --- | --- |
| `apps/web` | Next.js serves the pages. wagmi connects components to the wallet and chain. RainbowKit supplies the wallet picker when a WalletConnect project ID is configured. The app offers injected wallet connections without that ID. |
| `packages/contracts` | Foundry compiles, tests, and deploys the Solidity contracts. `TestFaucet` owns the minting permission for its test assets. `MockWETH9` wraps and redeems native ETH at a 1:1 rate. |
| `packages/shared` | Shared chain configuration and precision-safe amount formatting. `pnpm contracts:sync` generates typed ABIs from compilations so the app can encode calls and decode results against the same interface as the contracts. |
| `packages/db` | Workspace reserved for Drizzle schema and migrations. The root Docker Compose file configures the PostgreSQL service. |
| `apps/indexer` | Workspace reserved for the chain reader and analytics API. Its runtime will be Bun. |

### What happens when someone claims a token?

1. The browser uses the configured RPC URL to read the faucet's asset addresses and the latest block timestamp. These reads can also work for a visitor with no connected wallet.
2. The wallet address gives the browser an account to look up. The page reads that address's balance and next claim time. Each asset has its own cooldown.
3. The browser asks the wallet to sign a call to `claim(token)`. The wallet chooses whether to submit it and pays gas in native ETH.
4. The faucet checks the chain ID, the token address, and the cooldown using the block timestamp. It records when the next claim is allowed and calls the token's mint function for the sender. The EVM rolls back both changes if minting fails.
5. On a successful receipt the browser refreshes the balance and cooldown. Base Sepolia transactions have explorer links when configured. Anvil shows the receipt's transaction hash.

The test token `tWETH` and the wrapped native ETH contract are distinct assets. A faucet claim mints freely issued `tWETH`. Wrapped ETH is minted on deposit and burned on withdrawal against the contract's ETH balance. The distinction matters when the V2 router adds native ETH routes.

### Amounts and contract interfaces

An ERC-20 stores whole units. For `tUSDC` with six decimals, the balance `1250000` represents 1.25 tokens. The same stored integer represents 0.0125 tokens for the eight-decimal `tWBTC`. Solidity and TypeScript retain these integers as `uint256` and `bigint`. The browser inserts the decimal point when it displays a value. The planned indexer uses PostgreSQL `NUMERIC(78,0)` for raw amounts and integer strings in JSON responses. This preserves exact values across the database and API.

An ABI describes a contract's callable functions, errors, and event fields. Foundry writes it alongside the compiled bytecode. Generating TypeScript from that artifact gives viem the precise argument and return types and lets a UI error handler recognize custom Solidity errors.

## Exchange and analytics

The V2 constant-product AMM starts with factory and pair contracts. Later phases add a router, a frontend for the exchange, and an analytics reader. The concentrated-liquidity engine comes after the Core gates and will hold its own pools and positions.

```mermaid
flowchart LR
    Wallet["User's wallet"] -->|"Signs and submits"| Chain["Ethereum test network"]
    Web["Next.js web app"] -->|"Reads balances and quotes"| Chain
    Chain --- V2["V2 factory, pairs, and router"]
    Chain --- CL["CL factory, pools, and NFT position manager"]
    Chain -->|"Logs and block headers"| Worker["Bun and viem indexer"]
    Worker -->|"Atomic batches"| DB[("PostgreSQL")]
    DB --> API["REST and SSE API"]
    API -->|"History and metrics"| Web
```

### On-chain execution

The V2 factory creates one pair per token combination and keeps a registry. A pair holds the reserves and enforces the fee-adjusted constant-product invariant on each swap. Liquidity providers receive fungible shares proportional to their stake. The router quotes and executes a user-supplied path, forwards outputs to the next pool, and enforces the user's slippage limits and deadline. It wraps or unwraps native ETH at the start or end of the path. See the [AMM math guide](amm-math.md) for a worked swap and the liquidity formulas.

A concentrated-liquidity pool will activate liquidity only across the selected range. Its ticks are boundaries where active liquidity changes, and its fixed-point price and fee accumulators support accurate accounting across those changes. The position manager represents each user position as an NFT because positions can have distinct ranges and balances.

### Live V2 screens

The browser reads the V2 factory registry and pool state at one block. It compares routes up to three hops using shared integer math, then asks the deployed router for a quote on the selected path. Transaction forms ask the wallet to submit an approval when allowance is insufficient and wait for the on-chain receipt before refreshing balances. The local history view reads events directly from the chain's recent blocks.

### Historical data and chain changes

The indexer will read logs in block ranges starting at a verified deployment block. It will store each event by chain, transaction hash, and log index, so retrying a batch doesn't count an event twice. The same database transaction will store the batch and advance the cursor, which is the worker's saved position after a restart.

A chain reorganization can replace blocks that the worker previously saw. The worker will compare stored block hashes and parent hashes with the current chain. If a hash differs, it will find the last block both versions share, remove records derived from subsequent blocks, and rebuild rollups from the replacement history. Confirmations reduce the chance of processing a block that gets replaced and introduce a small delay that the health endpoint will expose.

Analytics will only reflect indexed activity. The worker will calculate testnet USD prices from pools anchored to the designated test USD token, retain unavailable prices as missing data, and report the block used for the calculation. REST supports historical queries, and server-sent events let the browser refresh on new activity. The browser can poll during a stream outage. The arbitrage monitor will evaluate quotes read-only, including swap fees, impact, and estimated gas. The API and worker will have no wallet keys or authority to execute trades.

### Trust and recovery

The wallet controls signing. Wallet addresses, transaction hashes, and indexed metrics can be public on testnets. The frontend must use the correct chain ID and deployment address, and the worker must check that its RPC and cursors match that chain. If PostgreSQL is lost, it can be rebuilt from the deployment block and chain history. If RPC access is lost, chain-dependent reads become unavailable and analytics display their last indexed block.

See [the decisions log](decisions.md) for the trade-offs behind these boundaries and [the local runbook](phase-1.md) for the first phase's commands.
