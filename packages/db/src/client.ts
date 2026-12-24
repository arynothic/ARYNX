import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import * as schema from "./schema";

export function connectDatabase(url: string) {
  const sql = new SQL(url, { max: 10 });
  return { db: drizzle(sql, { schema }), close: () => sql.close() };
}

export type Database = ReturnType<typeof connectDatabase>["db"];
export type DatabaseTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
