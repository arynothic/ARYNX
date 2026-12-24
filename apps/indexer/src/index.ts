import { connectDatabase } from "@arynx/db";
import { createApi } from "./api/app";
import { readConfig, rpcClient } from "./config";
import { Indexer } from "./worker/indexer";

const config = readConfig(process.env);
const { db, close } = connectDatabase(config.DATABASE_URL);
const worker = new Indexer(db, rpcClient(config.RPC_URL), config);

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

const processing = worker.run(stop.signal, (update) => {
  if (update.events || update.type === "reorg") {
    console.log(`Indexed ${update.events} events through block ${update.block ?? "before deployment"} (${update.type})`);
  }
  publish(update);
});

async function shutdown() {
  if (stop.signal.aborted) return;
  stop.abort();
  await api.stop(true);
  await processing;
  await close();
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
