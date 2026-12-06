/**
 * `datosParaPayout` (T-44d, L1): el RUT descifrado debe calzar con el
 * `titularRutIndex` guardado. Firestore en memoria con sellador y peppers REALES
 * del emulador. Datos 100 % sintéticos.
 */
import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { blindIndexRut } from "@kuadrai/crypto";
import { calcularDv, PayoutAccountSchema, type PayoutAccount } from "@kuadrai/shared";
import { loginReciente } from "@/lib/auth/politica";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

type SesionPrueba = { uid: string; roles: string[]; authTimeS?: number };
const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria, sesion: null as SesionPrueba | null }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login" });
    return h.sesion;
  },
  reautenticacionReciente: (s: SesionPrueba, ahora: number = Date.now()) => loginReciente(s.authTimeS, ahora),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

const { registrarCuentaCobro } = await import("./acciones");
const { datosParaPayout } = await import("./servidor");
const { ESTADO_INICIAL_CUENTA_COBRO } = await import("./esquemas");
const { pepperBlindIndex } = await import("@/lib/crypto/sealer");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const CAMI = "u-cami";
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_CAMI = rut(15432987);
const RUT_OTRO = rut(17654321);
const NUMERO = "009876543217";

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.setSystemTime(T0);
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  h.fs = crearFirestoreMemoria();
  h.sesion = { uid: CAMI, roles: ["freelancer"], authTimeS: Math.floor(Date.now() / 1000) - 30 };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function cuentaRegistrada(): Promise<PayoutAccount> {
  const r = await registrarCuentaCobro(ESTADO_INICIAL_CUENTA_COBRO, {
    bancoCodigo: "0001",
    tipoCuenta: "2",
    numeroCuenta: NUMERO,
    titularNombre: "Camila Andrea Rojas",
    titularRut: RUT_CAMI,
  });
  expect(r.estado).toBe("ok");
  return PayoutAccountSchema.parse(Object.values(h.fs.docs("payoutAccounts"))[0]);
}

describe("datosParaPayout: RUT descifrado vs titularRutIndex (L1)", () => {
  it("con el índice correcto descifra y queda redactado al serializar", async () => {
    const c = await cuentaRegistrada();
    expect(c.titularRutIndex).toBe(blindIndexRut(RUT_CAMI, pepperBlindIndex()));
    const datos = await datosParaPayout(c);
    expect(datos.accountbank_num).toBe(NUMERO);
    expect(JSON.stringify(datos)).not.toContain("9876543217");
    expect(inspect(datos)).not.toContain("9876543217");
  });

  it("si el índice guardado no calza con el RUT descifrado, lanza un error sin datos", async () => {
    const c = await cuentaRegistrada();
    const alterada = { ...c, titularRutIndex: blindIndexRut(RUT_OTRO, pepperBlindIndex()) };
    const error = await datosParaPayout(alterada).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error!.message).toBe("El titular de la cuenta de cobro no calza con su índice");
    const [cuerpo] = RUT_CAMI.split("-");
    const [cuerpoOtro] = RUT_OTRO.split("-");
    for (const dato of [cuerpo!, cuerpoOtro!, "9876543217", "Rojas"]) expect(`${error!.message} ${error!.stack ?? ""}`).not.toContain(dato);
  });
});
