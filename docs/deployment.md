# Deploy ArynX to Base Sepolia

Base Sepolia has chain ID 84532. The deployment script accepts canonical WETH at `0x4200000000000000000000000000000000000006`. It deploys the faucet, V2 factory, and router and verifies that the configured WETH address has contract code. The faucet starts without seeded balances on Base Sepolia. Its tokens can be claimed from a wallet to create and fund pools. [Official Base addresses](https://docs.base.org/specifications/reference/base-contracts), [Base network chain IDs](https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_chainId)

## Dry-run against a fork

Run a read-only fork in one terminal:

```bash
anvil --fork-url https://sepolia.base.org --chain-id 84532 --host 127.0.0.1 --port 18547
```

From the repository root, simulate with a local unlocked sender:

```bash
ARYNX_FORK_RPC=http://127.0.0.1:18547
ARYNX_FORK_ACCOUNT=$(cast rpc eth_accounts --rpc-url "$ARYNX_FORK_RPC" | bun -e 'console.log((await Bun.stdin.json())[0])')
(cd packages/contracts && env -u DEPLOYER_PRIVATE_KEY forge script --root . script/Deploy.s.sol:Deploy \
  --sig 'run(address)' 0x0000000000000000000000000000000000000000 \
  --rpc-url "$ARYNX_FORK_RPC" --sender "$ARYNX_FORK_ACCOUNT")
```

The Phase 7 dry-run completed against a Base Sepolia fork and initialized the router with canonical WETH. The printed addresses are simulation results.

## Publish the contracts

Use a funded, dedicated Base Sepolia deployer. Put `BASE_SEPOLIA_RPC_URL`, `DEPLOYER_PRIVATE_KEY`, and `BASESCAN_API_KEY` in your terminal environment or private deployment secret store. `BASE_SEPOLIA_WETH` is optional and defaults to the canonical address.

```bash
(cd packages/contracts && ETHERSCAN_API_KEY="$BASESCAN_API_KEY" forge script --root . script/Deploy.s.sol:Deploy \
  --sig 'run(address)' 0x0000000000000000000000000000000000000000 \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast --verify --verifier etherscan)
pnpm -s contracts:addresses 84532 --json
```

Foundry uses its Etherscan-compatible verifier. If needed, supply `--etherscan-api-key "$BASESCAN_API_KEY"` or set `ETHERSCAN_API_KEY` to your API key in the command environment for verification. The export uses successful broadcast receipts and includes the factory's actual deployment block. Keep keys in the shell or hosting secrets. [Foundry scripting and verification](https://www.getfoundry.sh/forge/index.html)

## Host the application

1. Provision a managed PostgreSQL database. Provide `DATABASE_URL` privately and run `pnpm --filter @arynx/db migrate`.
2. Run `pnpm --filter @arynx/indexer start` on a Bun-compatible host or container. Set `CHAIN_ID=84532`, `RPC_URL`, `DATABASE_URL`, `FACTORY_ADDRESS`, `FACTORY_DEPLOY_BLOCK`, and `USD_ANCHOR_ADDRESS`. The anchor is the faucet's second asset. Set `WEB_ORIGIN` to the exact HTTPS frontend origin and use `HOST=0.0.0.0` behind the host's reverse proxy. Omit `CONFIRMATIONS` to use the Base Sepolia default of three.
3. Deploy `apps/web` on Vercel or a Next.js host with the whole monorepo available to pnpm. Build after setting the public variables emitted by `pnpm -s contracts:addresses 84532`, plus a browser-accessible `NEXT_PUBLIC_RPC_URL` and `NEXT_PUBLIC_INDEXER_URL`. Add `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` if using WalletConnect.
4. Verify `/ready`, the indexer's chain ID and lag, the frontend's selected network, and a faucet claim from a fresh test wallet.

The deployment gate used a fork simulation because live deployment credentials were absent. Published Base Sepolia addresses need successful broadcast and verification receipts.

## Optional CL deployment on Base Sepolia

After verifying and funding the V2 deployment, use the same Base Sepolia RPC and dedicated testnet deployer to run `forge script` from `packages/contracts`. Dry-run before adding `--broadcast`.

```bash
forge script --root . script/DeployCL.s.sol:DeployCL \
  --sig 'run(address,bool)' "$ARYNX_FAUCET" false \
  --rpc-url "$BASE_SEPOLIA_RPC_URL"
```

The seed flag is restricted to Anvil. After broadcast, `pnpm -s contracts:addresses 84532 --json` exports both factories, the routers and manager addresses available from the broadcasts, and their deployment blocks. Configure the CL settings before the indexer reaches that block or replay to a fresh database. The ArynX project does not currently publish live Base Sepolia addresses.
