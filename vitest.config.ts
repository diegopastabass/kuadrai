import { defineConfig } from "vitest/config";

// Tests unitarios de todo el monorepo. Los tests de Security Rules viven en
// tests/rules y corren aparte contra el emulador (pnpm test:rules).
export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "harness/**/*.test.ts", "functions/**/*.test.ts", "apps/web/src/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "tests/**"],
  },
});
