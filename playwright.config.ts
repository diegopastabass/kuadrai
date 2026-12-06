/**
 * Smoke E2E de kuadrAI (T-57). Se corre a mano con `pnpm e2e`; NO entra a
 * `pnpm verify` ni a CI: necesita Microsoft Edge instalado y un server arriba
 * (local con emuladores o la demo en Render). Ver docs/e2e.md.
 */
import { defineConfig } from "@playwright/test";

const baseURL = process.env.BASE_URL ?? "http://localhost:3000";
const esLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(baseURL);

// Render free duerme el servicio: el primer request tarda ~1 min en despertar.
const navegacion = esLocal ? 60_000 : 120_000;

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "tests/e2e/.resultados",
  // `next dev` compila cada ruta la primera vez: también en local hay margen.
  timeout: esLocal ? 180_000 : 360_000,
  expect: { timeout: esLocal ? 30_000 : 90_000 },
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL,
    channel: "msedge",
    viewport: { width: 1280, height: 800 },
    locale: "es-CL",
    timezoneId: "America/Santiago",
    navigationTimeout: navegacion,
    actionTimeout: esLocal ? 30_000 : 60_000,
    screenshot: "only-on-failure",
    trace: "off",
    video: "off",
  },
  projects: [{ name: "edge", use: { channel: "msedge" } }],
});
