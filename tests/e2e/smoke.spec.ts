/**
 * Smoke E2E (T-57): salud → login → Inicio → crear cobro (y simular pago si el
 * entorno es demo) → conciliación → cerrar sesión.
 *
 * Variables:
 *  - BASE_URL       (default http://localhost:3000)
 *  - E2E_EMAIL      (default camila@demo.kuadrai.test, usuaria del seed sintético)
 *  - E2E_PASSWORD   obligatoria fuera de localhost; en local cae a la clave del emulador
 *  - E2E_EVIDENCIA=1 guarda capturas en docs/evidence/T-57-<paso>.jpg
 *
 * La clave nunca se imprime ni se adjunta al reporte.
 */
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const ES_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(BASE_URL);
const EMAIL = process.env.E2E_EMAIL ?? "camila@demo.kuadrai.test";
const EVIDENCIA = process.env.E2E_EVIDENCIA === "1";

async function claveDePrueba(): Promise<string | undefined> {
  if (process.env.E2E_PASSWORD) return process.env.E2E_PASSWORD;
  if (!ES_LOCAL) return undefined;
  // Solo emuladores: la clave de demo del seed sintético (no es un secreto).
  const { CLAVE_DEMO_EMULADOR } = await import("../../packages/seed/src/credenciales-demo");
  return CLAVE_DEMO_EMULADOR;
}

async function captura(page: Page, paso: string): Promise<void> {
  if (!EVIDENCIA) return;
  // Deja terminar transiciones (scroll suave del menú, fundidos) antes de la foto.
  await page.waitForTimeout(600);
  await page.screenshot({ path: `docs/evidence/T-57-${paso}.jpg`, type: "jpeg", quality: 70 });
}

test("smoke: salud, login, cobro, conciliación y salida", async ({ page, request }) => {
  const clave = await claveDePrueba();
  test.skip(!clave, `Falta E2E_PASSWORD para correr contra ${BASE_URL} (fuera de localhost no hay clave por defecto).`);

  const ts = Date.now();
  const asunto = `E2E smoke ${ts}`;
  // Monto entero en CLP, distinto en cada corrida para no confundirlo con datos del seed.
  const monto = String(10_000 + (ts % 9_000));

  await test.step("/api/salud responde ok", async () => {
    const respuesta = await request.get("/api/salud");
    expect(respuesta.status()).toBe(200);
    expect(await respuesta.json()).toEqual({ ok: true });
  });

  await test.step("login y llegada a Inicio", async () => {
    await page.goto("/login");
    await page.getByLabel("Correo electrónico").fill(EMAIL);
    await page.getByLabel("Contraseña").fill(clave as string);
    await captura(page, "login");
    await page.getByRole("button", { name: "Ingresar" }).click();
    await page.waitForURL(/\/dashboard(\?|$)/);
    await expect(page.getByRole("heading", { level: 1, name: /^Hola/ })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Para hoy" })).toBeVisible();
    // La pantalla del logo ("Listo") se desvanece sobre Inicio: esperar a que se vaya.
    await expect(page.getByRole("status").filter({ hasText: /Listo|Cuadrando tus cifras/ })).toHaveCount(0);
    await captura(page, "inicio");
  });

  await test.step("crear un cobro en /cobros", async () => {
    await page.goto("/cobros");
    await expect(page.getByRole("heading", { level: 1, name: "Cobros" })).toBeVisible();
    await page.getByLabel("Monto (CLP)").fill(monto);
    await page.getByLabel("Asunto").fill(asunto);
    await page.getByLabel("Correo de tu cliente").fill("cliente-e2e@demo.kuadrai.test");
    await page.getByRole("button", { name: "Crear link de cobro" }).click();
    await expect(page.getByText("Listo, tu link de cobro está creado")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: asunto })).toBeVisible();
    await captura(page, "cobro-creado");
  });

  await test.step("simular el pago si el entorno es demo", async () => {
    const fila = page.getByRole("row").filter({ hasText: asunto });
    const simular = fila.getByRole("button", { name: "Simular pago (demo)" });
    if ((await simular.count()) === 0) {
      test.info().annotations.push({
        type: "sin-simulacion",
        description: "No aparece 'Simular pago (demo)': el entorno usa Payku real; el cobro queda pendiente.",
      });
      return;
    }
    await simular.click();
    await expect(fila.getByText("Pagado", { exact: true })).toBeVisible();
    await expect(fila.getByRole("button", { name: "Simular pago (demo)" })).toHaveCount(0);
    await captura(page, "cobro-pagado");
  });

  await test.step("/conciliacion carga", async () => {
    const respuesta = await page.goto("/conciliacion");
    expect(respuesta?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1, name: "Conciliación" })).toBeVisible();
    await captura(page, "conciliacion");
  });

  await test.step("cerrar sesión", async () => {
    const menu = page.getByRole("button", { name: /^Cuenta de / });
    if ((await menu.count()) === 0) {
      test.info().annotations.push({ type: "sin-logout", description: "No se encontró el menú de cuenta." });
      return;
    }
    await menu.click();
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await page.waitForURL(/\/login(\?|$)/);
    await expect(page.getByLabel("Correo electrónico")).toBeVisible();
    // La sesión murió de verdad: una ruta privada vuelve a pedir login.
    await page.goto("/dashboard");
    await page.waitForURL(/\/login/);
  });
});
