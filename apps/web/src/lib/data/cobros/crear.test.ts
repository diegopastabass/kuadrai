/**
 * `crearCobroInterno` (T-45b): marca del correo propio y canal en la auditoría.
 * Firestore en memoria, auditoría y sellador REALES (modo emulador) y el
 * proveedor mock real de Payku. Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { crearAlmacenMock } from "@kuadrai/integrations/payku";
import { ChargeSchema, type AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));

const { crearCobroInterno } = await import("./crear");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const UID = "u-cami";
const CLAVE_ALMACEN = Symbol.for("kuadrai.cobros.almacenMock");

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  vi.stubEnv("KUADRAI_PAGOS_DEMO", "");
  vi.stubEnv("PAYKU_PUBLIC_TOKEN", "");
  vi.stubEnv("KUADRAI_ORIGEN_APP", "https://app.kuadrai.test");
}

const auditoria = () => (Object.values(h.fs.docs("audit")) as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.setSystemTime(T0);
  entornoEmulador();
  h.fs = crearFirestoreMemoria();
  (globalThis as Record<symbol, unknown>)[CLAVE_ALMACEN] = crearAlmacenMock();
});
afterEach(() => vi.unstubAllEnvs());

describe("crearCobroInterno (T-45b)", () => {
  it("desde WhatsApp: el cobro queda con pagadorEmailEsPropio y la auditoría con canal=whatsapp", async () => {
    const r = await crearCobroInterno(UID, {
      monto: 36_000,
      asunto: "Venta: 3 × torta",
      emailPagador: "camila@demo.kuadrai.test",
      pagadorEmailEsPropio: true,
      canal: "whatsapp",
      origen: { tipo: "venta_chat" },
      pagadorNombre: "Sra. Ana",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const cobro = ChargeSchema.parse(h.fs.leer("charges", r.cobro.id));
    expect(cobro).toMatchObject({ pagadorEmailEsPropio: true, origen: { tipo: "venta_chat", id: r.cobro.id }, monto: 36_000 });
    const [evento] = auditoria();
    expect(evento).toMatchObject({ accion: "cobro.crear", resultado: "ok", motivo: "origen_venta_chat_proveedor_mock;canal=whatsapp" });
    expect(JSON.stringify(auditoria())).not.toContain("camila@");
    expect(verificarCadena(auditoria()).ok).toBe(true);
  });

  it("desde la app: sin la marca ni el canal (como antes)", async () => {
    const r = await crearCobroInterno(UID, { monto: 18_000, asunto: "Diseño de logo", emailPagador: "pagos@austral-ficticia.cl", origen: { tipo: "manual" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(h.fs.leer("charges", r.cobro.id)).not.toHaveProperty("pagadorEmailEsPropio");
    expect(auditoria()[0]!.motivo).toBe("origen_manual_proveedor_mock");
  });
});
