# Phase 1 runbook

## Local configuration

Follow the [README quick start](../README.md) to install dependencies, compile and test the contracts, generate their ABIs, and deploy to Anvil.

| Setting | File | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_CHAIN_ID` | `apps/web/.env.local` | Defaults to Anvil (31337). Set 84532 for a separately deployed Base Sepolia faucet. |
| `NEXT_PUBLIC_RPC_URL` | `apps/web/.env.local` | Browser-accessible RPC URL. Use the local HTTP endpoint on Anvil. |
| `NEXT_PUBLIC_ANVIL_FAUCET_ADDRESS` | `apps/web/.env.local` | The actual address returned by the Anvil deployment. Change it after resetting Anvil and redeploying. |
| `NEXT_PUBLIC_BASE_SEPOLIA_FAUCET_ADDRESS` | `apps/web/.env.local` | Address of a separately deployed faucet. |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | `apps/web/.env.local` | Optional ID for the WalletConnect relay. Browser extensions can connect without it. |
| `POSTGRES_PASSWORD` | root `.env` | Local password for the Compose PostgreSQL instance. |
| `POSTGRES_PORT` | root `.env` | Loopback port for PostgreSQL. Defaults to 5432. |

Values prefixed `NEXT_PUBLIC_` are visible to the browser. Keep secrets out of those values. The local deploy script uses a node-managed Anvil account and the Git ignore rules exclude local environment files and Foundry broadcast outputs.

To start PostgreSQL in preparation for Phase 6, copy `.env.example` to `.env`, set `POSTGRES_PASSWORD`, and run `docker compose up -d postgres`. On Linux, verify that the current user can access the Docker daemon with `docker info`.

## Wallet smoke test

1. Open `http://localhost:3000/faucet`. Verify the five asset symbols and fixed amounts come from the contract.
2. In a browser wallet, add a custom network with RPC URL `http://127.0.0.1:8545`, chain ID `31337`, and native symbol ETH. Use a development wallet address.
3. From a terminal, fund your development wallet for gas from an unlocked Anvil account. The variables `ARYNX_ANVIL_RPC` and `ARYNX_ANVIL_ACCOUNT` below are set during the README deploy step.

   ```bash
   read -r -p 'Development wallet address: ' ARYNX_WALLET_ADDRESS
   cast send "$ARYNX_WALLET_ADDRESS" --value 1ether \
     --rpc-url "$ARYNX_ANVIL_RPC" --from "$ARYNX_ANVIL_ACCOUNT" --unlocked
   ```

4. Connect the wallet. Switch away from Anvil, confirm that the network banner appears, then use it to switch back.
5. Claim `tUSDC`. Approve the request in the wallet and verify the receipt succeeds. For a fresh account, the new balance should display 2,000 tokens in human units and the raw contract value should be `2000000000`. Use `cast call "$ARYNX_FAUCET_ADDRESS" 'assets()(address[5])' --rpc-url "$ARYNX_ANVIL_RPC"` to retrieve the token addresses after setting `ARYNX_FAUCET_ADDRESS` to the deployed faucet address. Query `balanceOf(address)(uint256)` on the second asset to check the raw units.
6. Verify that `tUSDC` enters cooldown and the same wallet can still claim `tWBTC`. Decline a claim in the wallet and verify the page displays the rejection.

## Gate results

| Command or check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile --offline` | Passed with strict peer dependency checks using pnpm 9.15.9. |
| `forge fmt --root . --check` | Passed with Foundry 1.11.0 from `packages/contracts`. |
| `forge build --root .` | Compiled with Solidity 0.8.28. |
| `pnpm test:contracts` | All eight tests passed across the faucet and wrapped ETH suites. |
| `pnpm contracts:sync` | Generated types from the three compiled contract ABIs. |
| `pnpm typecheck` | Passed for the shared package and web app. |
| `pnpm build` | Passed with the Node.js Webpack builder. The wallet dependency tree emitted bundler warnings for optional modules and an unused Tempo loader. |
| `POSTGRES_PASSWORD=configuration-check docker compose config --quiet` | Passed. Phase 1 uses the Anvil RPC for chain state. |
| `forge script … --unlocked --broadcast` | Deployed the faucet and wrapped ETH to loopback Anvil, chain 31337. Faucet `0x5FbDB2315678afecb367f032d93F642f64180aa3`, wrapped ETH `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`. |
| Chromium wallet smoke test | Passed using an injected test wallet and real Anvil transactions. Verified all five amounts, chain switching, declined requests, per-asset cooldown, and successful claims of 2,000 `tUSDC` and 0.1 `tWBTC`. Raw balances were `2000000000` and `10000000`. |

The smoke test used an unlocked Anvil account through the browser's wallet interface. A separate MetaMask extension and the WalletConnect relay were outside this run.
