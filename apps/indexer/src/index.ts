import { connectDatabase } from "@arynx/db";
import { scanArbitrage } from "./arb/monitor";
import { createApi } from "./api/app";
import { readConfig, rpcClient } from "./config";
import { Indexer } from "./worker/indexer";

const config = readConfig(process.env);
const { db, close } = connectDatabase(config.DATABASE_URL);
const client = rpcClient(config.RPC_URL);
const worker = new Indexer(db, client, config);

try {
  await worker.verifyDeployment();
} catch (error) {
  await close();
  throw error;
}

const { app, publish } = createApi(db, config, worker);
const stop = new AbortController();
const api = Bun.serve({
  port: config.PORT,
  hostname: config.HOST,
  idleTimeout: 30,
  fetch: (request, server) => app.fetch(request, { clientIp: server.requestIP(request)?.address }),
});
console.log(`ArynX indexer listening on ${config.HOST}:${api.port} for chain ${config.CHAIN_ID}`);

let nextScan = 0;
let dirty = true;
let scanning: Promise<void> | undefined;
const monitorTimer = setInterval(() => {
  if (!dirty || scanning || Date.now() < nextScan) return;
  dirty = false;
  nextScan = Date.now() + config.ARB_INTERVAL_MS;
  scanning = scanArbitrage(db, client, config).then((result) => {
    if (result) publish(result);
  }).catch((error: unknown) => {
    dirty = true;
    console.error("Arbitrage scan failed", error instanceof Error ? error.message : String(error));
  }).finally(() => { scanning = undefined; });
}, 1_000);

const processing = worker.run(stop.signal, (update) => {
  if (update.events || update.type === "reorg") {
    dirty = true;
    console.log(`Indexed ${update.events} events through block ${update.block ?? "before deployment"} (${update.type})`);
  }
  publish(update);
});

async function shutdown() {
  if (stop.signal.aborted) return;
  stop.abort();
  clearInterval(monitorTimer);
  await api.stop(true);
  await Promise.all([processing, scanning]);
  await close();
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
