import { createPublicClient, http, isAddress, zeroAddress } from "viem";
import type { Address } from "viem";
import { z } from "zod";

const address = z.custom<Address>((value) =>
  typeof value === "string" && isAddress(value) && value.toLowerCase() !== zeroAddress)
  .transform((value) => value.toLowerCase() as Address);

const configSchema = z.object({
  CHAIN_ID: z.coerce.number().int().refine((value) => value === 31337 || value === 84532).default(31337),
  RPC_URL: z.url(),
  DATABASE_URL: z.url(),
  FACTORY_ADDRESS: address,
  FACTORY_DEPLOY_BLOCK: z.string().regex(/^\d+$/).transform(BigInt),
  USD_ANCHOR_ADDRESS: address,
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().min(1).default("127.0.0.1"),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  CONFIRMATIONS: z.string().regex(/^\d{1,4}$/).transform(BigInt).optional(),
  MAX_BLOCK_RANGE: z.string().regex(/^[1-9]\d{0,3}$/).transform(BigInt).prefault("250"),
  POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(120_000).default(500),
});

export function readConfig(env: NodeJS.ProcessEnv) {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid indexer settings: ${result.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  }
  return { ...result.data, CONFIRMATIONS: result.data.CONFIRMATIONS ?? (result.data.CHAIN_ID === 31337 ? 0n : 3n) };
}

export type IndexerConfig = ReturnType<typeof readConfig>;

export function rpcClient(url: string) {
  return createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 0 }), cacheTime: 0 });
}

export type ChainClient = ReturnType<typeof rpcClient>;
