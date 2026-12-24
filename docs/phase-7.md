# Phase 7 · Verification and Base Sepolia dry-run

The [security review](security.md) records the V2 threat model, controls, and testnet limitations. The [deployment guide](deployment.md) covers the Base Sepolia fork simulation, live deployment inputs, and indexer and frontend hosting.

Start a freshly seeded Anvil stack using the [V2 runbook](phase-5.md) and [indexer runbook](phase-6.md). Then run the contract and TypeScript gates from the repository root:

```bash
(cd packages/contracts && forge build --root . --sizes && forge test --root .)
(cd packages/contracts && forge snapshot --root . --check --fuzz-seed 0x4152594e58)
pnpm lint
pnpm test
TEST_DATABASE_URL="$DATABASE_URL" pnpm --filter @arynx/indexer test:integration
pnpm typecheck
pnpm build
```

Install the Playwright browser once with `pnpm --filter @arynx/web exec playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to your installed Chromium binary. Start the production build and point Playwright to the same chain and deployment:

```bash
E2E_WEB_URL=http://localhost:3000 E2E_ANVIL_RPC=http://127.0.0.1:8545 \
E2E_FAUCET_ADDRESS="$ARYNX_FAUCET" E2E_FACTORY_ADDRESS="$ARYNX_FACTORY" pnpm test:e2e
```

Playwright allocates and funds a temporary wallet on loopback Anvil. Chromium covers read-only pool, analytics, and history views, then claims tokens, swaps, adds liquidity, and removes shares with real transactions. The mobile check confirms that the swap card contains its interactive controls. Phase 8 defines the concentrated-liquidity, calculator, and arbitrage routes with their own browser checks.

## Gate results

- Foundry passed all 33 tests, including two fuzz tests at 512 runs each, and the stateful suite executed 32,768 calls without reverts. The contract size and saved gas checks passed.
- All five TypeScript unit tests and the PostgreSQL reorg test passed. Lint and typecheck passed. The production build was clean with `NODE_OPTIONS=--no-experimental-webstorage` on Node 26.
- Both Playwright tests passed against freshly seeded Anvil, including indexed reads and the wallet transaction flow at desktop and mobile widths.
- Forge simulated the faucet, factory, and router deployment on a Base Sepolia fork and verified canonical WETH bytecode through the Base RPC. Live deployment credentials were absent.
