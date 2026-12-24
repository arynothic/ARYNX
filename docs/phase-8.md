# Run both AMM engines on Anvil

Start from a clean checkout with Node, Bun, pnpm, Foundry, and Docker available. Keep Anvil running in its own terminal.

```bash
pnpm install --frozen-lockfile
pnpm --filter @arynx/contracts deps
(cd packages/contracts && forge build --root .)
pnpm contracts:sync
anvil --host 127.0.0.1 --chain-id 31337 --block-time 2
```

From a second terminal, deploy both engines and seed the demo. These scripts use the unlocked Anvil account for actual deposits and swaps.

```bash
export ARYNX_ANVIL_RPC=http://127.0.0.1:8545
ARYNX_ACCOUNT=$(cast rpc eth_accounts --rpc-url "$ARYNX_ANVIL_RPC" | bun -e 'console.log((await Bun.stdin.json())[0])')
arynx_script() {
  (cd packages/contracts && forge script --root . "$@" --rpc-url "$ARYNX_ANVIL_RPC" \
    --sender "$ARYNX_ACCOUNT" --unlocked --broadcast --gas-estimate-multiplier 250)
}
arynx_script script/Deploy.s.sol:Deploy --sig 'run(address)' "$ARYNX_ACCOUNT"
arynx_address() {
  pnpm -s contracts:addresses 31337 --json | bun -e 'console.log((await Bun.stdin.json())["31337"][process.argv[1]])' "$1"
}
ARYNX_FAUCET=$(arynx_address faucet)
ARYNX_ROUTER=$(arynx_address router)
arynx_script script/SeedDemo.s.sol:SeedDemo --sig 'run(address,address)' "$ARYNX_FAUCET" "$ARYNX_ROUTER"
arynx_script script/DeployCL.s.sol:DeployCL --sig 'run(address,bool)' "$ARYNX_FAUCET" true
```

Start PostgreSQL. Store the generated password only in the ignored root configuration. Use a development database dedicated to this Anvil deployment.

```bash
umask 077
if [ ! -e .env ]; then
  printf 'POSTGRES_PASSWORD=%s\nPOSTGRES_PORT=5432\n' "$(openssl rand -hex 24)" > .env
fi
set -a
source .env
set +a
docker compose up -d --wait postgres
export DATABASE_URL="postgresql://arynx:${POSTGRES_PASSWORD}@127.0.0.1:${POSTGRES_PORT:-5432}/arynx"
pnpm --filter @arynx/db migrate
```

The worker starts at the V2 factory receipt and also scans the CL factory and manager from their deployment. Configure it before the first backfill. When adding CL to an indexer that already advanced past the CL deployment block, replay into a fresh database.

```bash
export CHAIN_ID=31337 RPC_URL="$ARYNX_ANVIL_RPC" CONFIRMATIONS=0
export FACTORY_ADDRESS="$(arynx_address factory)" FACTORY_DEPLOY_BLOCK="$(arynx_address factoryBlock)"
export WETH_ADDRESS="$(arynx_address weth)"
export USD_ANCHOR_ADDRESS="$(cast call "$ARYNX_FAUCET" 'assets()(address[5])' --rpc-url "$ARYNX_ANVIL_RPC" --json | bun -e 'console.log((await Bun.stdin.json())[0][1])')"
export CL_FACTORY_ADDRESS="$(arynx_address clFactory)" CL_POSITION_MANAGER_ADDRESS="$(arynx_address clPositionManager)"
export CL_DEPLOY_BLOCK="$(arynx_address clBlock)"
pnpm --filter @arynx/indexer start
```

From the repository root in a new terminal, write the public settings and start Next.js. In an existing checkout, retain any additional local settings before replacing the public configuration.

```bash
{
  pnpm -s contracts:addresses 31337
  printf '%s\n' 'NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545' 'NEXT_PUBLIC_INDEXER_URL=http://127.0.0.1:4000'
} > apps/web/.env.local
pnpm dev
```

Open the [swap terminal](http://localhost:3000/swap) or the [pool explorer](http://localhost:3000/pools). The calculator and arbitrage monitor also work without a wallet. To mint or trade, follow the [local wallet setup](phase-1.md#wallet-smoke-test).

## Gate commands

```bash
(cd packages/contracts && forge test --root . --fuzz-seed 0x4152594e58 && forge build --root . --sizes)
(cd packages/contracts && forge snapshot --root . --check --fuzz-seed 0x4152594e58)
pnpm test
TEST_DATABASE_URL="$DATABASE_URL" TEST_ANVIL_PORT=18547 pnpm --filter @arynx/indexer test:integration
pnpm typecheck
pnpm lint
pnpm build
```

The browser test suite needs the running web app, live indexer, deployed faucet, V2 factory, CL position manager, and CL pool with swap candles. Use a local Chromium installation via `PLAYWRIGHT_CHROMIUM_EXECUTABLE` or install Playwright's pinned Chromium with `pnpm --filter @arynx/web exec playwright install chromium`.

```bash
export E2E_WEB_URL=http://localhost:3000 E2E_ANVIL_RPC=http://127.0.0.1:8545
export E2E_FAUCET_ADDRESS="$(arynx_address faucet)" E2E_FACTORY_ADDRESS="$(arynx_address factory)"
export E2E_CL_MANAGER_ADDRESS="$(arynx_address clPositionManager)"
export E2E_CL_POOL_ADDRESS="$(cast call "$(arynx_address clFactory)" 'allPools(uint256)(address)' 0 --rpc-url "$E2E_ANVIL_RPC")"
pnpm test:e2e
```

## Verification evidence

| Gate | Result |
| --- | --- |
| Foundry tests | 42 passed across 11 suites. Four fuzz tests ran 512 cases each. V2 and CL each completed 256 stateful runs, 32,768 calls, and zero reverts. |
| Contract sizes and gas | CL factory 15,162 bytes, pool 12,749 bytes, and position manager 10,207 bytes of runtime code. The seeded gas snapshot matches. |
| TypeScript tests | 10 shared tests and one indexer unit test passed. |
| PostgreSQL integration | One test passed. Duplicate batches left totals unchanged. Replacement blocks rolled back V2 swaps, CL swaps, and an NFT transfer. Replay matched a fresh database. |
| Anvil API | Eight funded pools and separate TVL for both engines. The indexer reported zero blocks of lag. |
| Typecheck, lint and build | Workspace typecheck, ESLint with zero warnings, Foundry formatting, and the Next.js Webpack production build passed. |
| Chromium browser | Four tests passed. The injected test wallet sent real faucet, V2 swap and LP, and CL swap, mint, decrease, and collect transactions on Anvil. Read-only analytics, candles, tick liquidity, arbitrage, and the calculator were checked alongside mobile layout. |

The CL frontend compares direct CL pools with V2 routes of up to three hops. Arbitrage scans use a bounded input search and configured per-hop gas estimates. Base Sepolia deployment remains at the V2 fork dry-run milestone. WalletConnect requires a project ID for the relay. Slither was unavailable and the repository documents a manual security review.
