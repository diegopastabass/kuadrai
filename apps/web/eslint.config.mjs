import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  {
    // La KEK de prueba (LocalKeyWrapper) nunca llega a la app (auditoría T-06).
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["@kuadrai/crypto/testing"], message: "Solo tests, seed y emuladores." }] }],
    },
  },
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generados por `astryx theme build` (no editar a mano).
    "src/themes/**/*.d.ts",
    "src/themes/**/*.doc.mjs",
  ]),
]);

export default eslintConfig;
