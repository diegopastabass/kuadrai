/**
 * Selección del proveedor de payouts (`proveedor.ts`, ADR-0008 + T-53): mock en el
 * emulador y en la nube con `KUADRAI_DEMO=1` SIN token de Payku; con tokens
 * sandbox, el adapter real de sandbox; sin nada, falla cerrado. Y el almacén del
 * mock es en memoria: tras reiniciar, una reconsulta no cambia el estado.
 * Sin red. Firestore en memoria y auditoría REAL. Datos 100 % sintéticos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorPayout, MockPayoutAdapter, PaykuPayoutAdapter } from "@kuadrai/integrations/payku";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));

const { obtenerProveedorPayout } = await import("./proveedor");
const { reconsultarPayout } = await import("./estados");

const CLAVE_ALMACEN = Symbol.for("kuadrai.payouts.almacenMock");
const T0 = Date.parse("2026-12-05T15:00:00Z");

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  vi.stubEnv("KUADRAI_PAGOS_DEMO", "");
  vi.stubEnv("KUADRAI_DEMO", "");
  vi.stubEnv("KUADRAI_PAYOUT_SANDBOX", "");
  vi.stubEnv("PAYKU_PUBLIC_TOKEN", "");
  vi.stubEnv("PAYKU_PRIVATE_TOKEN", "");
  vi.stubEnv("PAYKU_ENV", "development");
  vi.stubEnv("PAYKU_PERMITIR_PRODUCCION", "");
}

/** App Hosting tal como en apphosting.yaml, sin tokens de Payku. */
function entornoNubeDemo() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
  vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
  vi.stubEnv("K_SERVICE", "kuadrai-web");
  vi.stubEnv("KUADRAI_DEMO", "1");
  vi.stubEnv("KUADRAI_PAYOUT_SANDBOX", "1");
}

const conTokens = () => {
  vi.stubEnv("PAYKU_PUBLIC_TOKEN", "tkpu-ficticio");
  vi.stubEnv("PAYKU_PRIVATE_TOKEN", "tkpr-ficticio");
};

beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CLAVE_ALMACEN];
  entornoEmulador();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("proveedor de payouts", () => {
  it("en el emulador: siempre el mock, aunque haya tokens", () => {
    expect(obtenerProveedorPayout()).toBeInstanceOf(MockPayoutAdapter);
    conTokens();
    expect(obtenerProveedorPayout()).toBeInstanceOf(MockPayoutAdapter);
  });

  it("en la nube con KUADRAI_DEMO=1 y sin token: NO hay PayOut mock, falla cerrado (payments-risk T-53)", () => {
    entornoNubeDemo();
    expect(() => obtenerProveedorPayout()).toThrow(ErrorPayout);
  });

  it("en la nube con KUADRAI_DEMO=1 y solo el token privado: tampoco hay mock", () => {
    entornoNubeDemo();
    vi.stubEnv("PAYKU_PRIVATE_TOKEN", "tkpr-ficticio");
    expect(() => obtenerProveedorPayout()).toThrow(ErrorPayout);
  });

  it("en la nube con KUADRAI_DEMO=1 y tokens sandbox: Payku sandbox real, no el mock", () => {
    entornoNubeDemo();
    conTokens();
    expect(obtenerProveedorPayout()).toBeInstanceOf(PaykuPayoutAdapter);
  });

  it.each(["", "true", " 1"])("en la nube con KUADRAI_DEMO=%j y sin token: falla cerrado", (valor) => {
    entornoNubeDemo();
    vi.stubEnv("KUADRAI_DEMO", valor);
    expect(() => obtenerProveedorPayout()).toThrow(ErrorPayout);
  });

  it("en la nube con PAYKU_ENV=production y tokens: ni mock ni sandbox", () => {
    entornoNubeDemo();
    conTokens();
    vi.stubEnv("PAYKU_ENV", "production");
    expect(() => obtenerProveedorPayout()).toThrow(ErrorPayout);
  });

  it("en la nube con Payku en producción: ni mock ni sandbox", () => {
    entornoNubeDemo();
    vi.stubEnv("PAYKU_PERMITIR_PRODUCCION", "true");
    expect(() => obtenerProveedorPayout()).toThrow(ErrorPayout);
  });

  it("en el emulador, tras reiniciar (almacén vacío), la reconsulta falla y el payout no cambia de estado", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    h.fs = crearFirestoreMemoria();
    h.fs.sembrar("payouts", "pp-chg_1", {
      id: "pp-chg_1",
      ownerUid: "u-pyme",
      creadoEn: T0 - 60_000,
      actualizadoEn: T0 - 60_000,
      preparedPaymentId: "pp-chg_1",
      chargeId: "chg_1",
      cobradorId: "u-cami",
      payoutAccountId: "pa-1",
      monto: 2000,
      estado: "pending",
      identificadorPayout: "mockpo_pp-chg_1",
      firmaHash: "a".repeat(64),
    });
    const proveedor = obtenerProveedorPayout();
    await expect(proveedor.consultarPayout("mockpo_pp-chg_1")).rejects.toMatchObject({ codigo: "no_encontrado" });
    expect(await reconsultarPayout("pp-chg_1", { proveedor })).toEqual({ tipo: "consulta_fallida" });
    expect(h.fs.leer("payouts", "pp-chg_1")).toMatchObject({ estado: "pending" });
  });
});
