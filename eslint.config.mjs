import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  globalIgnores([
    "**/.next/**", "**/next-env.d.ts", "**/dist/**", "**/out/**", "**/test-results/**", "**/playwright-report/**",
    "packages/contracts/lib/**", "packages/contracts/cache/**", "packages/contracts/broadcast/**",
    "packages/shared/src/abis/**", "packages/db/drizzle/meta/**",
  ]),
  ...nextVitals,
  ...nextTs,
  { settings: { next: { rootDir: "apps/web/" }, react: { version: "19.3" } } },
]);
