import type { Database } from "@arynx/db";
import { tokens } from "@arynx/db/schema";
import { activityType, apiAddress, arbitrageStrategy, candleInterval, engineName, rangeName } from "@arynx/shared/schemas/api";
import { asc, eq, sql } from "drizzle-orm";
import { parseUnits } from "viem";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { IndexerConfig } from "../config";
import type { Indexer } from "../worker/indexer";
import { analytics, getActivity, getCandles, getPool, getPositions, getTicks, listOpportunities, listPools } from "./read";

const limit = z.coerce.number().int().min(1).max(100).default(25);
const timestamp = z.string().regex(/^\d{1,16}$/).transform(BigInt);
const cursor = z.string().regex(/^\d{1,16}-\d{1,9}$/);
const activityQuery = z.object({
  type: z.union([activityType, z.literal("all")]).optional(),
  wallet: apiAddress.optional(), pool: apiAddress.optional(), token: apiAddress.optional(),
  from: timestamp.optional(), to: timestamp.optional(), cursor: cursor.optional(), limit,
}).refine(({ from, to }) => from === undefined || to === undefined || from <= to);

const candleQuery = z.object({
  interval: candleInterval.default("1h"), from: timestamp.optional(), to: timestamp.optional(),
  limit: z.coerce.number().int().min(1).max(1_000).default(250),
}).refine(({ from, to }) => from === undefined || to === undefined || from <= to);

const poolsQuery = z.object({
  engine: engineName.optional(), search: z.string().trim().max(80).optional(),
  sort: z.enum(["tvl", "volume", "fees", "apr", "created"]).default("tvl"),
  order: z.enum(["asc", "desc"]).default("desc"), limit,
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

type Update = NonNullable<Awaited<ReturnType<Indexer["step"]>>> | { type: "arbitrage"; block: bigint; events: number };
type Listener = (update: Update) => void;
type HttpEnv = { Bindings: { clientIp?: string } };

function encode(value: unknown) {
  return JSON.stringify(value, (_, field: unknown) => typeof field === "bigint" ? field.toString() : field);
}

export function createApi(db: Database, config: IndexerConfig, indexer: Indexer) {
  const app = new Hono<HttpEnv>();
  const scope = { db, chainId: config.CHAIN_ID };
  const listeners = new Set<Listener>();
  const requestCounts = new Map<string, { count: number; until: number }>();
  const origin = new URL(config.WEB_ORIGIN).origin;
  let sweepAt = 0;
  let streams = 0;

  function publish(update: Update) {
    if (update.events || update.type === "reorg") for (const listen of listeners) listen(update);
  }

  app.use("*", cors({ origin, allowMethods: ["GET", "OPTIONS"], allowHeaders: ["Accept", "Last-Event-ID"] }));
  app.use("*", async (context, next) => {
    const now = Date.now();
    if (now >= sweepAt) {
      for (const [key, bucket] of requestCounts) if (bucket.until <= now) requestCounts.delete(key);
      sweepAt = now + 30_000;
    }
    const key = context.env?.clientIp ?? "local";
    let bucket = requestCounts.get(key);
    if (!bucket || bucket.until <= now) {
      if (requestCounts.size >= 10_000) return context.json({ error: { code: "rate_limited" } }, 429);
      bucket = { count: 0, until: now + 60_000 };
      requestCounts.set(key, bucket);
    }
    if (++bucket.count > 240) {
      context.header("Retry-After", String(Math.ceil((bucket.until - now) / 1_000)));
      return context.json({ error: { code: "rate_limited" } }, 429);
    }
    await next();
  });

  async function health() {
    const [status] = await Promise.all([indexer.status(), db.execute(sql`select 1`)]);
    const ready = status.lagBlocks !== null && status.lagBlocks <= config.CONFIRMATIONS + 1n;
    return { chainId: config.CHAIN_ID, database: "ok", ...status, ready };
  }

  app.get("/api/health", async (context) => context.body(encode(await health()), 200, { "Content-Type": "application/json" }));
  app.get("/health", async (context) => context.body(encode(await health()), 200, { "Content-Type": "application/json" }));
  app.get("/ready", async (context) => {
    const result = await health();
    return context.body(encode(result), result.ready ? 200 : 503, { "Content-Type": "application/json" });
  });

  app.get("/api/tokens", async (context) => {
    const rows = await db.select().from(tokens).where(eq(tokens.chainId, config.CHAIN_ID))
      .orderBy(asc(tokens.symbol), asc(tokens.address));
    return context.body(encode(rows), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/pools", async (context) => {
    const query = poolsQuery.safeParse(context.req.query());
    if (!query.success) return context.json({ error: { code: "invalid_query", fields: query.error.issues.map((e) => e.path.join(".")) } }, 400);
    return context.body(encode(await listPools(scope, query.data)), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/pools/:address", async (context) => {
    const address = apiAddress.safeParse(context.req.param("address"));
    if (!address.success) return context.json({ error: { code: "invalid_address" } }, 400);
    const pool = await getPool(scope, address.data);
    if (!pool) return context.json({ error: { code: "pool_not_found" } }, 404);
    return context.body(encode(pool), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/pools/:address/ticks", async (context) => {
    const address = apiAddress.safeParse(context.req.param("address"));
    if (!address.success) return context.json({ error: { code: "invalid_address" } }, 400);
    return context.body(encode(await getTicks(scope, address.data)), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/arbitrage/opportunities", async (context) => {
    const query = z.object({
      strategy: arbitrageStrategy.optional(), onlyProfitable: z.enum(["true", "false"]).optional(),
      minProfitUsd: z.string().regex(/^-?\d{1,12}(\.\d{1,18})?$/).transform((value) => parseUnits(value, 18)).optional(),
      limit,
    }).safeParse(context.req.query());
    if (!query.success) return context.json({ error: { code: "invalid_query" } }, 400);
    return context.body(encode(await listOpportunities(scope, {
      ...query.data, onlyProfitable: query.data.onlyProfitable === "true",
    })), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/pools/:address/candles", async (context) => {
    const address = apiAddress.safeParse(context.req.param("address"));
    const query = candleQuery.safeParse(context.req.query());
    if (!address.success || !query.success) return context.json({ error: { code: "invalid_query" } }, 400);
    const { interval, from, to, limit } = query.data;
    return context.body(encode(await getCandles(scope, address.data, interval, from, to, limit)), 200, {
      "Content-Type": "application/json",
    });
  });

  app.get("/api/pools/:address/history", async (context) => {
    const address = apiAddress.safeParse(context.req.param("address"));
    const query = activityQuery.safeParse(context.req.query());
    if (!address.success || !query.success) return context.json({ error: { code: "invalid_query" } }, 400);
    const { type, ...options } = query.data;
    return context.body(encode(await getActivity(scope, {
      ...options, pool: address.data, type: type === "all" ? undefined : type,
    })), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/analytics/overview", async (context) => {
    const query = rangeName.default("24h").safeParse(context.req.query("range"));
    if (!query.success) return context.json({ error: { code: "invalid_range" } }, 400);
    return context.body(encode(await analytics(scope, query.data)), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/positions/:wallet", async (context) => {
    const address = apiAddress.safeParse(context.req.param("wallet"));
    if (!address.success) return context.json({ error: { code: "invalid_address" } }, 400);
    return context.body(encode(await getPositions(scope, address.data)), 200, { "Content-Type": "application/json" });
  });

  app.get("/api/transactions", async (context) => {
    const query = activityQuery.safeParse(context.req.query());
    if (!query.success) return context.json({ error: { code: "invalid_query" } }, 400);
    const { type, ...options } = query.data;
    return context.body(encode(await getActivity(scope, { ...options, type: type === "all" ? undefined : type })), 200, {
      "Content-Type": "application/json",
    });
  });

  app.get("/api/stream", (context) => {
    if (streams >= 100) return context.json({ error: { code: "stream_capacity" } }, 503);
    streams++;
    return streamSSE(context, async (stream) => {
      let wake: (() => void) | undefined;
      let received: Update | undefined;
      const listener: Listener = (update) => {
        received = update;
        wake?.();
      };
      listeners.add(listener);
      stream.onAbort(() => wake?.());
      try {
        await stream.writeSSE({ event: "ready", data: encode({ chainId: config.CHAIN_ID }), retry: 3_000 });
        while (!stream.aborted) {
          if (!received) await new Promise<void>((resolve) => {
            const timer = setTimeout(done, 12_000);
            function done() { clearTimeout(timer); wake = undefined; resolve(); }
            wake = done;
          });
          if (stream.aborted) break;
          const update = received;
          received = undefined;
          await stream.writeSSE({ event: update?.type ?? "heartbeat", data: encode(update ?? {}) });
        }
      } finally {
        listeners.delete(listener);
        streams--;
      }
    });
  });

  app.notFound((context) => context.json({ error: { code: "not_found" } }, 404));
  app.onError((error, context) => {
    console.error("Indexer API request failed", context.req.path, error.name);
    return context.json({ error: { code: "service_unavailable" } }, 503);
  });

  return { app, publish };
}
