# Run the Anvil indexer

Follow the [V2 runbook](phase-5.md) to deploy and seed Anvil. Keep Anvil running while starting PostgreSQL and the indexer. The example assumes Anvil port 8545 and front-end port 3000.

1. Copy the root `.env.example` to `.env`, set `POSTGRES_PASSWORD` to a private local value, and start PostgreSQL.

   ```bash
   docker compose up -d --wait postgres
   ```

2. Copy `packages/db/.env.example` to `packages/db/.env`. Set `DATABASE_URL` to the local PostgreSQL connection string, with the configured password and port. Run the migrations.

   ```bash
   pnpm --filter @arynx/db migrate
   ```

3. Copy `apps/indexer/.env.example` to `apps/indexer/.env`. Set the same `DATABASE_URL`, use the Anvil RPC URL, and use the exported factory address and factory deployment block.

   ```bash
   pnpm -s contracts:addresses 31337 --json
   cast call "$ARYNX_FAUCET" 'assets()(address[5])' --rpc-url http://127.0.0.1:8545
   ```

   Set `USD_ANCHOR_ADDRESS` to the second address, which is tUSDC. Run the indexer in a separate terminal.

   ```bash
   pnpm --filter @arynx/indexer start
   curl -fsS http://127.0.0.1:4000/api/health
   ```

4. Set `NEXT_PUBLIC_INDEXER_URL=http://127.0.0.1:4000` in `apps/web/.env.local` and set the indexer's `WEB_ORIGIN` to the exact frontend origin. For a production preview, rebuild before starting the web app.

   ```bash
   pnpm build
   pnpm --filter @arynx/web start
   ```

## Recovery and verification

The worker writes block headers, raw events, rollups, and the cursor in one PostgreSQL transaction. Duplicate events share a unique key. On a hash mismatch, the worker finds the last common block, deletes the orphaned events, and replays the retained journal before resuming. The integration test exercises both duplicate delivery and a real Anvil snapshot and replacement block. It compares the rebuilt tables with a fresh replay.

Run the loopback integration test with a PostgreSQL URL whose role can create two temporary databases. The test starts and stops its own Anvil instance on port 18546 and removes the two databases it created.

```bash
pnpm test
TEST_DATABASE_URL="$DATABASE_URL" pnpm --filter @arynx/indexer test:integration
pnpm typecheck
```

## Gate results

All five TypeScript unit tests passed. The PostgreSQL integration test delivered duplicate logs, replaced a block on isolated Anvil, and matched the recovered database to a fresh replay. The live Anvil API reported zero blocks of lag. The production browser build displayed indexed analytics and OHLCV candles, showed real transaction rows, and refreshed the swap count after a confirmed trade sent an SSE notification.
