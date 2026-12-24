# ArynX

ArynX is a testnet decentralized exchange project. The application starts with five test assets, a faucet, and wrapped ETH on a local Ethereum network. The [architecture guide](docs/architecture.md) explains the implemented foundation and how the two AMM engines, event indexer, and analytics fit together.

| Phase | Status |
| --- | --- |
| 0. Environment | Foundry, Bun, Node, pnpm, Git, and the Docker daemon are available. Optional Slither is absent. |
| 1. Foundation | Build, contract tests, and the Anvil wallet gate passed. |
| 2. V2 factory and pair | Deterministic factory, LP shares, swaps, fees, and TWAP. All 20 contract tests pass. |
| 3. Router and swaps | All 31 Foundry tests pass, including two fuzz tests at 512 runs each. Factory and router deployed on Anvil. |
| 4. Liquidity accounting and invariants | 33 tests passed. Stateful LP checks completed 32,768 calls with zero reverts. |
| 5. Core frontend | Live V2 screens and shared math. Swap, deposit, and withdrawal verified on Anvil. |
| 6. Indexer and protocol analytics | PostgreSQL replay and reorg recovery passed. Indexed charts, trades, and live updates verified on Anvil. |
| 7. Security review and testnet deployment | Core release gates passed. Base Sepolia fork dry-run completed. |
| 8. Concentrated liquidity, arbitrage monitoring, IL calculator | Real CL pools, NFT liquidity, indexed spread monitoring, and a position-aware scenario calculator. |

![The swap terminal showing a contract quote from Anvil](docs/images/swap.webp)

[See the concentrated-liquidity pool with indexed tick depth and price history](docs/images/concentrated.webp).

## Run locally

Use the [complete Anvil and PostgreSQL quick start](docs/phase-8.md) to deploy and seed both engines and start the indexer and web app. Live Base Sepolia deployments require the credentials described in the [deployment guide](docs/deployment.md).

| Network | Deployment addresses |
| --- | --- |
| Anvil (31337) | `pnpm -s contracts:addresses 31337 --json` reads your local broadcast receipts. |
| Base Sepolia (84532) | No live ArynX addresses published. |

## Run just the faucet

Use Node 22 or newer for pnpm, pnpm 9.15.9 for installs, Bun 1.4 or newer for the app, and the Ethereum [Foundry toolchain](https://getfoundry.sh/introduction/installation). The deployment commands use Anvil's accounts on your machine. Keep Anvil bound to loopback.

```bash
pnpm install --frozen-lockfile
pnpm --filter @arynx/contracts deps
(cd packages/contracts && forge build --root . && forge test --root .)
pnpm contracts:sync
pnpm typecheck
pnpm build
```

Start Anvil in a separate terminal. The two-second block interval lets the faucet countdown advance even when nobody sends a transaction.

```bash
anvil --host 127.0.0.1 --chain-id 31337 --block-time 2
```

Deploy to Anvil using its first unlocked account. The script prints the addresses for the faucet, wrapped ETH, V2 factory, and router.

```bash
export ARYNX_ANVIL_RPC=http://127.0.0.1:8545
ARYNX_ANVIL_ACCOUNT=$(cast rpc eth_accounts --rpc-url "$ARYNX_ANVIL_RPC" | bun -e 'console.log((await Bun.stdin.json())[0])')
(cd packages/contracts && forge script --root . script/Deploy.s.sol:Deploy \
  --sig 'run(address)' "$ARYNX_ANVIL_ACCOUNT" \
  --rpc-url "$ARYNX_ANVIL_RPC" --sender "$ARYNX_ANVIL_ACCOUNT" --unlocked --broadcast)
cp -n apps/web/.env.example apps/web/.env.local
```

Set `NEXT_PUBLIC_ANVIL_FAUCET_ADDRESS` in `apps/web/.env.local` to the deployed `TestFaucet` address. Start the web app with `pnpm dev` and open [the faucet](http://localhost:3000/faucet). For the complete wallet walkthrough, including funding a wallet without importing a development key, see the [Phase 1 runbook](docs/phase-1.md). The faucet reads Anvil directly.

To open the swap terminal and pool explorer, [seed the V2 markets on Anvil](docs/phase-5.md). The seed sends liquidity deposits and swaps through the deployed contracts. To load historical charts, [start PostgreSQL and the indexer](docs/phase-6.md).

## Interviewer guide

- Trace a multi-hop swap through the V2 router, then compare it with how a CL pool moves across initialized ticks. [AMM math](docs/amm-math.md)
- Follow the journal, cursor, and replay through an Anvil snapshot and replacement block. [Indexer integration test](apps/indexer/integration/reorg.test.ts)
- Compare the indexer's cost-basis estimates with live NFT ownership and entitlement from the position manager. [Architecture](docs/architecture.md)
- Inspect mixed-decimal inputs, integer ABI quotes, and real approvals and receipts. [Browser tests](apps/web/e2e)

## Documentation

- [Architecture](docs/architecture.md) explains components, signing, indexing and reorgs, and where each kind of data comes from.
- [Architecture decisions](docs/decisions.md) explains the choices behind Bun, pnpm, Foundry, and the Phase 1 design.
- [Phase 1 runbook](docs/phase-1.md) contains local setup, configuration, and verification evidence.
- The [Phase 2](docs/phase-2.md), [Phase 3](docs/phase-3.md), and [Phase 4](docs/phase-4.md) runbooks cover the factory, router, and Foundry verification gates.
- [Phase 5 runbook](docs/phase-5.md) covers deployment export, V2 market seeding, and the browser wallet flow.
- [Indexer runbook](docs/phase-6.md) and [REST API](docs/api.md) describe local analytics setup, recovery, and query formats.
- [Phase 7 runbook](docs/phase-7.md), [security review](docs/security.md), and [deployment guide](docs/deployment.md) cover release verification and testnet deployment.
- [AMM math](docs/amm-math.md) explains V2 pricing, liquidity shares, and the time-weighted price.
- [Phase 8 runbook](docs/phase-8.md) covers both engines, the arbitrage monitor, and reproducible local verification.
- [Foundry gas snapshot](packages/contracts/.gas-snapshot) includes V2 and CL measurements.
