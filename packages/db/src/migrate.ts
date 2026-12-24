import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/bun-sql/migrator";
import { connectDatabase } from "./client";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to run migrations.");
const { db, close } = connectDatabase(url);
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
  console.log("PostgreSQL migrations complete");
} finally {
  await close();
}
