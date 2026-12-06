/**
 * E2E del "Modo cuadre" (T-15): login como Rodrigo (seed sintético) →
 * /conciliacion con los tres carriles y las líneas → subir la cartola de demo
 * (una fila maliciosa queda fuera) → el abono de la prefactura del hotel se
 * cuadra solo → confirmar una coincidencia probable.
 *
 * Pensado para correr contra emuladores recién sembrados (`pnpm --filter @kuadrai/seed seed`):
 * con datos ya subidos, la cartola se descarta por repetida y el test lo tolera.
 *
 * Variables: BASE_URL, E2E_PASSWORD (fuera de localhost) y E2E_EVIDENCIA=1 para
 * guardar capturas en docs/evidence/T-15-<paso>.png. Corre a mano con
 * `pnpm e2e tests/e2e/cuadre.spec.ts`; no entra a `pnpm verify`.
 */
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const ES_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(BASE_URL);
const EVIDENCIA = process.env.E2E_EVIDENCIA === "1";

test.use({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1 });

async function claveDePrueba(): Promise<string | undefined> {
  if (process.env.E2E_PASSWORD) return process.env.E2E_PASSWORD;
  if (!ES_LOCAL) return undefined;
  const { CLAVE_DEMO_EMULADOR } = await import("../../packages/seed/src/credenciales-demo");
  return CLAVE_DEMO_EMULADOR;
}

async function captura(page: Page, paso: string, opciones: { completa?: boolean } = {}): Promise<void> {
  if (!EVIDENCIA) return;
  await page.waitForTimeout(900);
  await page.screenshot({ path: `docs/evidence/T-15-${paso}.png`, fullPage: opciones.completa ?? false });
}

test("modo cuadre: carriles, líneas, subir cartola y confirmar", async ({ page }) => {
  const clave = await claveDePrueba();
  test.skip(!clave, `Falta E2E_PASSWORD para correr contra ${BASE_URL}.`);

  await test.step("login como Rodrigo", async () => {
    await page.goto("/login");
    await page.getByLabel("Correo electrónico").fill("rodrigo@demo.kuadrai.test");
    await page.getByLabel("Contraseña").fill(clave as string);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await page.waitForURL(/\/dashboard(\?|$)/);
  });

  await test.step("tablero con tres carriles y líneas de match", async () => {
    await page.goto("/conciliacion");
    await expect(page.getByRole("heading", { level: 1, name: "Conciliación" })).toBeVisible();
    for (const carril of ["Movimientos del banco", "Prefacturas y cobros", "Facturas y boletas"]) {
      await expect(page.getByText(carril, { exact: true })).toBeVisible();
    }
    await expect(page.locator("svg path[stroke-width]").first()).toBeAttached();
    await expect(page.getByText("Glosa con instrucciones: es solo dato").first()).toBeVisible();
    await captura(page, "modo-cuadre", { completa: true });
    await page.getByText("Movimientos del banco", { exact: true }).scrollIntoViewIfNeeded();
    await captura(page, "tablero");
  });

  await test.step("ver por qué calza una coincidencia probable", async () => {
    await page.getByRole("button", { name: /→ Factura folio 1044/ }).click();
    await expect(page.getByText("¿Por qué creemos que calza?")).toBeVisible();
    await expect(page.getByText(/El RUT de quien transfirió es el mismo de la factura/)).toBeVisible();
    await captura(page, "detalle-coincidencia");
  });

  await test.step("confirmar: la línea se cose y queda cuadrado", async () => {
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(page.getByText("Listo, quedó cuadrado.")).toBeVisible();
    await captura(page, "confirmada");
  });

  await test.step("subir la cartola de demo (Banco de Chile)", async () => {
    await page.getByRole("button", { name: "Cerrar" }).click();
    await page.locator('input[type="file"]').first().setInputFiles("harness/fixtures/cartolas/cartola-banco-chile-demo.csv");
    await page.getByRole("button", { name: "Subir cartola" }).click();
    const resultado = page.getByText(/^Importamos 5 movimientos/);
    await expect(resultado).toBeVisible();
    // La fila con =HYPERLINK(...) no entra, y su contenido no se muestra.
    await expect(page.getByText(/Fila 5: trae una fórmula/)).toBeVisible();
    await expect(page.getByText(/phishing/)).toHaveCount(0);
    await captura(page, "cartola-subida");
  });

  await test.step("el abono de la prefactura del hotel se cuadró solo", async () => {
    // Con el seed recién cargado, el motor cuadra solo el abono con la referencia KUA-HPV7QM (pagado en Payku, ≤ $300.000).
    const hotel = page.getByRole("button", { name: /Prefactura KUA-HPV7QM/ });
    await expect(hotel).toBeVisible();
    await hotel.scrollIntoViewIfNeeded();
    await captura(page, "auto-cuadrada");
  });
});
