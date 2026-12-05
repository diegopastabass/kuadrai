import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const ruta = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Tests unitarios de todo el monorepo. Los tests de Security Rules viven en
// tests/rules y corren aparte contra el emulador (pnpm test:rules).
export default defineConfig({
  resolve: {
    alias: [
      // Mismo alias que apps/web/tsconfig.json.
      { find: /^@\/(.*)$/, replacement: `${ruta("./apps/web/src/")}$1` },
      // `server-only` lanza fuera de RSC: en Node se reemplaza por un módulo vacío.
      { find: /^server-only$/, replacement: ruta("./harness/vitest/server-only.ts") },
    ],
  },
  test: {
    include: ["packages/**/*.test.ts", "harness/**/*.test.ts", "functions/**/*.test.ts", "apps/web/src/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "tests/**"],
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts", "apps/web/src/lib/**/*.ts", "apps/web/src/app/api/**/*.ts"],
      exclude: ["**/*.test.ts", "**/index.ts", "**/*.d.ts"],
      reporter: ["text-summary", "text"],
    },
  },
});
