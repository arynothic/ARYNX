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
