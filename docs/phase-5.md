# Seed and verify the V2 terminal

Start Anvil and deploy the contracts using the [README commands](../README.md). Use the seed recipient from that deployment as the unlocked sender below. The demo uses that recipient's test tokens and native ETH for the first deposits.

```bash
pnpm -s contracts:addresses 31337 --json
```

Take the faucet and router addresses printed by the export and run the seed from `packages/contracts`. The larger gas estimate allows for TWAP writes when Anvil mines the real swaps in later blocks than the script simulation.

```bash
export ARYNX_ANVIL_RPC=http://127.0.0.1:8545
ARYNX_ANVIL_ACCOUNT=$(cast rpc eth_accounts --rpc-url "$ARYNX_ANVIL_RPC" | bun -e 'console.log((await Bun.stdin.json())[0])')
read -r -p 'TestFaucet address: ' ARYNX_FAUCET
read -r -p 'ArynXRouter address: ' ARYNX_ROUTER
(cd packages/contracts && forge script --root . script/SeedDemo.s.sol:SeedDemo \
  --sig 'run(address,address)' "$ARYNX_FAUCET" "$ARYNX_ROUTER" \
  --rpc-url "$ARYNX_ANVIL_RPC" --sender "$ARYNX_ANVIL_ACCOUNT" --unlocked \
  --broadcast --gas-estimate-multiplier 250)
```

The script funds six pools and sends four swaps. Running it again skips already funded pools and submits another set of demo swaps. If a broadcast is incomplete, `--start-fresh` archives the previous broadcast log before running the seed again.

Use `pnpm -s contracts:addresses 31337` to print the public environment settings. Copy the output into `apps/web/.env.local` and set `NEXT_PUBLIC_RPC_URL` to your Anvil URL. For a production preview, run `pnpm typecheck`, `pnpm build`, and `pnpm --filter @arynx/web start`. Next.js embeds the public contract settings at build time.

1. Browse `/pools` without a wallet and open a pool to read its reserves and activity.
2. Connect a development wallet at `/faucet` and claim `tUSDC` and `tWETH`. Fund the wallet with Anvil ETH if needed.
3. At `/swap`, enter an amount of `tUSDC`, approve it, then swap for `tWETH`. Verify the receipt succeeds and balances update.
4. At `/add`, deposit a proportional amount of both assets. Approve each asset when prompted.
5. At `/positions`, approve spending LP shares and remove part of the position. Verify the remaining share balance.
6. At `/history`, check that the swap, deposit, and withdrawal appear in the recent activity. Export CSV for raw token amounts.

## Gate results

`pnpm test` passed all four shared math tests, including quote vectors verified against the deployed router. `pnpm typecheck` and `pnpm build` passed. The build emitted the third-party wallet bundler warnings recorded in the [Phase 1 runbook](phase-1.md).

Chromium used an injected test wallet backed by Anvil. It verified six pools, traded `100 tUSDC`, added liquidity, withdrew half of the resulting LP shares, and displayed the confirmed activity. The swap controls fit both the desktop viewport and a 390-pixel mobile viewport. The chain returned successful receipts for the swap, deposit, and withdrawal.
