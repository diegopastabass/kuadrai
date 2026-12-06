/**
 * Cuenta de cobro (T-44a, ADR-0008) con Firestore en memoria, auditoría REAL y
 * sellador + blind index REALES en modo emulador (KEK y pepper de prueba).
 * Solo se reemplazan la sesión, el Admin SDK y `next/cache`. Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aadPara, blindIndexRut, verificarCadena } from "@kuadrai/crypto";
import { calcularDv, PayoutAccountSchema, type AuditEvent, type PayoutAccount } from "@kuadrai/shared";
import { loginReciente } from "@/lib/auth/politica";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const T0 = Date.parse("2026-12-05T15:00:00Z");
type SesionPrueba = { uid: string; roles: string[]; authTimeS?: number };

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: null as SesionPrueba | null,
  refresh: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fcuenta-cobro" });
    return h.sesion;
  },
  reautenticacionReciente: (s: SesionPrueba, ahora: number = Date.now()) => loginReciente(s.authTimeS, ahora),
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));
// Real por defecto; un test hace fallar el sellador (plataforma sin KMS).
vi.mock("@/lib/crypto/sealer", async (original) => {
  const real = await original<typeof import("@/lib/crypto/sealer")>();
  return { ...real, obtenerSealer: vi.fn(real.obtenerSealer) };
});

const { registrarCuentaCobro, revocarCuentaCobro } = await import("./acciones");
const { cuentaActivaDe, datosParaPayout, idCuentaCobro, indiceCuenta, vistaCuentaCobro, rutFormatoPayku } = await import("./servidor");
const { ESTADO_INICIAL_CUENTA_COBRO, LIMITE_REGISTRAR_CUENTA, MENSAJES_CUENTA_COBRO, textoCuenta } = await import("./esquemas");
const { obtenerSealer, pepperBlindIndex } = await import("@/lib/crypto/sealer");

const CAMI = "u-cami";
const OTRO = "u-otro";
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_CAMI = rut(15432987);
const RUT_OTRO = rut(17654321);
const NUMERO = "009876543217";
const NUMERO_2 = "55512340001";
const NOMBRE = "Camila Andrea Rojas";

const entrada = (extra: Record<string, unknown> = {}) => ({
  bancoCodigo: "0001",
  tipoCuenta: "2",
  numeroCuenta: NUMERO,
  titularNombre: NOMBRE,
  titularRut: RUT_CAMI,
  ...extra,
});
const registrar = (e: unknown) => registrarCuentaCobro(ESTADO_INICIAL_CUENTA_COBRO, e);
const sesionReciente = (uid = CAMI): SesionPrueba => ({ uid, roles: ["freelancer"], authTimeS: Math.floor(Date.now() / 1000) - 30 });
const cuentas = () => Object.values(h.fs.docs("payoutAccounts")) as PayoutAccount[];
const eventos = (uid = CAMI): AuditEvent[] =>
  (Object.values(h.fs.docs("audit")) as AuditEvent[]).filter((e) => e.ownerUid === uid).sort((a, b) => a.id.localeCompare(b.id));
const cadenaOk = (uid = CAMI) => {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string };
  return verificarCadena(eventos(uid), { cabezaEsperada: cabeza.hash }).ok;
};

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
}

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
beforeEach(() => {
  vi.setSystemTime(T0);
  entornoEmulador();
  h.fs = crearFirestoreMemoria();
  h.sesion = sesionReciente();
  h.refresh.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => vi.useRealTimers());

describe("registrarCuentaCobro: sesión, reautenticación y validación", () => {
  it("sin sesión redirige al login y no toca Firestore", async () => {
    h.sesion = null;
    await expect(registrar(entrada())).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });

  it("sin reautenticación reciente pide volver a iniciar sesión y no escribe nada", async () => {
    h.sesion = { uid: CAMI, roles: ["freelancer"], authTimeS: Math.floor(T0 / 1000) - 6 * 60 };
    expect(await registrar(entrada())).toEqual({ estado: "reautenticar", mensaje: MENSAJES_CUENTA_COBRO.reautenticar });
    h.sesion = { uid: CAMI, roles: ["freelancer"] };
    expect((await registrar(entrada())).estado).toBe("reautenticar");
    expect(h.fs.commits).toHaveLength(0);
  });

  it("RUT inválido (módulo 11): error en el campo, sin escribir ni consumir el límite", async () => {
    const [cuerpo, dv] = RUT_CAMI.split("-") as [string, string];
    const r = await registrar(entrada({ titularRut: `${cuerpo}-${dv === "0" ? "1" : "0"}` }));
    expect(r).toMatchObject({ estado: "error", porCampo: { titularRut: expect.stringMatching(/dígito verificador/) } });
    expect(h.fs.commits).toHaveLength(0);
    expect(h.fs.leer("rateLimits", CAMI)).toBeUndefined();
  });

  it("valida número, banco, tipo, nombre y campos extra", async () => {
    expect(await registrar(entrada({ numeroCuenta: "12a45" }))).toMatchObject({ porCampo: { numeroCuenta: expect.any(String) } });
    expect(await registrar(entrada({ numeroCuenta: "1".repeat(21) }))).toMatchObject({ porCampo: { numeroCuenta: expect.any(String) } });
    expect(await registrar(entrada({ bancoCodigo: "0012", numeroCuenta: "1".repeat(13) }))).toMatchObject({ porCampo: { numeroCuenta: expect.stringMatching(/BancoEstado/) } });
    expect(await registrar(entrada({ bancoCodigo: "9999" }))).toMatchObject({ porCampo: { bancoCodigo: expect.any(String) } });
    expect(await registrar(entrada({ tipoCuenta: "4" }))).toMatchObject({ porCampo: { tipoCuenta: expect.any(String) } });
    expect(await registrar(entrada({ titularNombre: "<script>" }))).toMatchObject({ porCampo: { titularNombre: expect.any(String) } });
    expect(await registrar(entrada({ ownerUid: OTRO }))).toMatchObject({ estado: "error" });
    expect(await registrar(null)).toMatchObject({ estado: "error" });
    expect(h.fs.commits).toHaveLength(0);
  });

  it("BancoEstado acepta hasta 12 dígitos y el número admite espacios y guiones al copiarlo", async () => {
    expect((await registrar(entrada({ bancoCodigo: "0012", numeroCuenta: "1234 5678-9012" }))).estado).toBe("ok");
    const [c] = cuentas();
    expect(c).toMatchObject({ bancoCodigo: "0012", bancoNombre: "BancoEstado", ultimos4: "9012" });
  });
});

describe("registrarCuentaCobro: cifrado, auditoría y reglas de negocio", () => {
  it("el número, RUT y nombre no quedan en claro en el documento y la auditoría no lleva PII", async () => {
    const r = await registrar(entrada());
    expect(r).toEqual({ estado: "ok", mensaje: MENSAJES_CUENTA_COBRO.registrada });
    expect(h.refresh).toHaveBeenCalledTimes(1);

    const [doc] = cuentas();
    const cuenta = PayoutAccountSchema.parse(doc);
    const pepper = pepperBlindIndex();
    const indice = indiceCuenta("0001", NUMERO, pepper);
    expect(cuenta).toMatchObject({
      id: idCuentaCobro(CAMI, indice),
      ownerUid: CAMI,
      bancoCodigo: "0001",
      bancoNombre: "Banco de Chile",
      tipoCuenta: "2",
      ultimos4: "3217",
      estado: "activa",
      titularRutIndex: blindIndexRut(RUT_CAMI, pepper),
      cuentaIndex: indice,
      activadaEn: T0,
    });
    // Reserva del número de cuenta para este uid (T-44c).
    expect(h.fs.leer("payoutAccountIndex", indice)).toEqual({ id: indice, ownerUid: CAMI, creadoEn: T0, actualizadoEn: T0, payoutAccountId: cuenta.id });
    const json = JSON.stringify(h.fs.docs("payoutAccounts"));
    expect(json).not.toContain(NUMERO);
    expect(json).not.toContain(NUMERO.replace(/^0+/, ""));
    expect(json).not.toContain(RUT_CAMI.split("-")[0]);
    expect(json).not.toContain("Camila");

    // Sellado con AAD = uid + ruta: no abre con otro uid.
    const aad = aadPara(CAMI, `payoutAccounts/${cuenta.id}`);
    expect(await obtenerSealer().open(cuenta.numeroCuentaSealed, aad)).toBe(NUMERO);
    await expect(obtenerSealer().open(cuenta.numeroCuentaSealed, aadPara(OTRO, `payoutAccounts/${cuenta.id}`))).rejects.toThrow();

    // Doc + límite + auditoría en la misma transacción.
    const lote = h.fs.commits.at(-1)!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["payoutAccounts", "payoutAccountIndex", "rateLimits", "audit", "auditHeads"]));
    expect(lote.find((w) => w.col === "payoutAccountIndex")!.op).toBe("create");
    const [ev] = eventos();
    expect(ev).toMatchObject({ accion: "cuenta_cobro.registrar", resultado: "ok", recurso: { coleccion: "payoutAccounts", id: cuenta.id } });
    expect(ev!.motivo).toBe("operacion=crear;tipo=2;titular=sin_verificar;reemplazadas=0");
    const jsonAudit = JSON.stringify(h.fs.docs("audit"));
    for (const pii of [NUMERO, NUMERO.replace(/^0+/, ""), "3217", RUT_CAMI.split("-")[0]!, "Camila", "Rojas"]) expect(jsonAudit).not.toContain(pii);
    expect(cadenaOk()).toBe(true);
  });

  it("si el perfil tiene RUT, el titular debe ser el mismo: rechaza y audita sin PII", async () => {
    h.fs.sembrar("users", CAMI, { uid: CAMI, rutIndex: blindIndexRut(RUT_CAMI, pepperBlindIndex()) });
    const r = await registrar(entrada({ titularRut: RUT_OTRO }));
    expect(r).toMatchObject({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.titularDistinto, porCampo: { titularRut: expect.any(String) } });
    expect(cuentas()).toHaveLength(0);
    expect(eventos().map((e) => [e.resultado, e.motivo])).toEqual([["rechazado", "causa=titular_distinto"]]);

    expect((await registrar(entrada())).estado).toBe("ok");
    expect(eventos().at(-1)!.motivo).toContain("titular=verificado_perfil");
    expect(cadenaOk()).toBe(true);
  });

  it("cuenta reservada por otro uid: rechazo neutro, auditoría 'cuenta_reservada' y nada del otro usuario", async () => {
    h.sesion = sesionReciente(OTRO);
    expect((await registrar(entrada({ titularRut: RUT_OTRO, titularNombre: "Pedro Soto" }))).estado).toBe("ok");
    const delOtro = h.fs.docs("payoutAccounts");
    const auditOtro = eventos(OTRO);

    h.sesion = sesionReciente(CAMI);
    // Mismo banco y cuenta, aunque se escriba sin ceros a la izquierda.
    const r = await registrar(entrada({ numeroCuenta: NUMERO.replace(/^0+/, "") }));
    expect(r).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.rechazoNeutro });
    expect(JSON.stringify(r)).not.toContain(OTRO);
    expect(cuentas().filter((c) => c.ownerUid === CAMI)).toHaveLength(0);
    expect(h.fs.docs("payoutAccounts")).toEqual(delOtro);
    expect(eventos(OTRO)).toEqual(auditOtro);
    const [ev] = eventos(CAMI);
    expect(ev).toMatchObject({ accion: "cuenta_cobro.registrar", resultado: "rechazado", motivo: "causa=cuenta_reservada" });
    expect(JSON.stringify(ev)).not.toContain(OTRO);
    expect(h.refresh).toHaveBeenCalledTimes(1); // solo el registro del otro
    expect(cadenaOk(CAMI)).toBe(true);

    // Aunque el otro la revoque, la reserva queda como señal histórica: sigue rechazada.
    const idOtro = Object.keys(delOtro)[0]!;
    h.sesion = sesionReciente(OTRO);
    expect((await revocarCuentaCobro({ cuentaId: idOtro })).estado).toBe("ok");
    h.sesion = sesionReciente(CAMI);
    expect(await registrar(entrada())).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.rechazoNeutro });
    expect(eventos(CAMI).at(-1)!.motivo).toBe("causa=cuenta_reservada");
    expect(h.fs.leer("payoutAccountIndex", indiceCuenta("0001", NUMERO, pepperBlindIndex()))).toMatchObject({ ownerUid: OTRO });
  });

  it("cuenta activa en otro uid sin reserva (anterior a T-44c): rechazo neutro con 'cuenta_compartida'", async () => {
    const indice = indiceCuenta("0001", NUMERO, pepperBlindIndex());
    h.fs.sembrar("payoutAccounts", "pa-legado", { id: "pa-legado", ownerUid: OTRO, cuentaIndex: indice, estado: "activa" });
    expect(await registrar(entrada())).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.rechazoNeutro });
    expect(eventos(CAMI).at(-1)!.motivo).toBe("causa=cuenta_compartida");
    expect(h.fs.leer("payoutAccountIndex", indice)).toBeUndefined();
  });

  it("activadaEn: se fija al crear, se conserva al re-registrar y se reinicia al reactivar o cambiar el titular", async () => {
    await registrar(entrada());
    const [c] = cuentas();
    expect(c!.activadaEn).toBe(T0);

    vi.setSystemTime(T0 + 60_000);
    h.sesion = sesionReciente();
    await registrar(entrada({ titularNombre: "Camila A. Rojas" }));
    expect(h.fs.leer("payoutAccounts", c!.id)).toMatchObject({ activadaEn: T0, creadoEn: T0 });

    vi.setSystemTime(T0 + 120_000);
    h.sesion = sesionReciente();
    await registrar(entrada({ titularRut: RUT_OTRO, titularNombre: "Pedro Soto" }));
    expect(h.fs.leer("payoutAccounts", c!.id)).toMatchObject({ activadaEn: T0 + 120_000, creadoEn: T0 });

    await revocarCuentaCobro({ cuentaId: c!.id });
    vi.setSystemTime(T0 + 3_600_000 * 25);
    h.sesion = sesionReciente();
    await registrar(entrada({ titularRut: RUT_OTRO, titularNombre: "Pedro Soto" }));
    expect(h.fs.leer("payoutAccounts", c!.id)).toMatchObject({ estado: "activa", activadaEn: T0 + 3_600_000 * 25, creadoEn: T0 });
  });

  it("si otra transacción toma la reserva entre medio, el registro falla entero (create)", async () => {
    const indice = indiceCuenta("0001", NUMERO, pepperBlindIndex());
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Simula la carrera: la reserva aparece entre la lectura y el commit.
    const original = h.fs.db.runTransaction.bind(h.fs.db);
    vi.spyOn(h.fs.db, "runTransaction").mockImplementationOnce(async (fn) =>
      original(async (tx) => {
        const r = await fn(tx);
        h.fs.sembrar("payoutAccountIndex", indice, { id: indice, ownerUid: OTRO });
        return r;
      }),
    );
    expect(await registrar(entrada())).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.errorGuardar });
    expect(cuentas()).toHaveLength(0);
    expect(h.fs.leer("payoutAccountIndex", indice)).toMatchObject({ ownerUid: OTRO });
    expect(JSON.stringify(log.mock.calls)).not.toContain(NUMERO);
  });

  it("reemplazar la cuenta revoca la anterior y audita ambas cosas", async () => {
    await registrar(entrada());
    const [primera] = cuentas();
    const r = await registrar(entrada({ bancoCodigo: "0037", tipoCuenta: "1", numeroCuenta: NUMERO_2 }));
    expect(r).toEqual({ estado: "ok", mensaje: MENSAJES_CUENTA_COBRO.reemplazada });

    expect(h.fs.leer("payoutAccounts", primera!.id)).toMatchObject({ estado: "revocada", actualizadoEn: T0 });
    const activas = cuentas().filter((c) => c.estado === "activa");
    expect(activas).toHaveLength(1);
    expect(activas[0]).toMatchObject({ bancoNombre: "Banco Santander", ultimos4: "0001", tipoCuenta: "1" });
    expect(eventos().map((e) => [e.accion, e.motivo])).toEqual([
      ["cuenta_cobro.registrar", "operacion=crear;tipo=2;titular=sin_verificar;reemplazadas=0"],
      ["cuenta_cobro.revocar", "causa=reemplazo"],
      ["cuenta_cobro.registrar", "operacion=crear;tipo=1;titular=sin_verificar;reemplazadas=1"],
    ]);
    expect(cadenaOk()).toBe(true);

    const vista = await vistaCuentaCobro(CAMI);
    expect(vista && textoCuenta(vista)).toBe("Banco Santander ••• 0001 · Cuenta corriente");
  });

  it("registrar dos veces la misma cuenta no la duplica y conserva creadoEn", async () => {
    await registrar(entrada());
    vi.setSystemTime(T0 + 60_000);
    h.sesion = sesionReciente();
    await registrar(entrada({ titularNombre: "Camila A. Rojas" }));
    expect(cuentas()).toHaveLength(1);
    expect(cuentas()[0]).toMatchObject({ creadoEn: T0, actualizadoEn: T0 + 60_000, estado: "activa" });
    expect(eventos().at(-1)!.motivo).toBe("operacion=actualizar;tipo=2;titular=sin_verificar;reemplazadas=0");
  });

  it("rate limit de 3 por día en rateLimits/{uid}.cuentaCobro, con merge y contando los rechazos", async () => {
    h.fs.sembrar("rateLimits", CAMI, { siiSync: { ventanaInicio: T0 - 5, n: 1 } });
    for (let i = 0; i < LIMITE_REGISTRAR_CUENTA.max; i++) expect((await registrar(entrada())).estado).toBe("ok");
    const r = await registrar(entrada());
    expect(r).toMatchObject({ estado: "error", mensaje: expect.stringMatching(/Espera un momento/) });
    expect(LIMITE_REGISTRAR_CUENTA).toEqual({ max: 3, ventanaMs: 86_400_000 });
    expect(h.fs.leer("rateLimits", CAMI)).toEqual({ siiSync: { ventanaInicio: T0 - 5, n: 1 }, cuentaCobro: { ventanaInicio: T0, n: 3 } });
    vi.setSystemTime(T0 + 3_600_000);
    h.sesion = sesionReciente();
    expect((await registrar(entrada())).estado).toBe("error"); // una hora no basta
    vi.setSystemTime(T0 + 86_400_000);
    h.sesion = sesionReciente();
    expect((await registrar(entrada())).estado).toBe("ok");
  });

  it("sin cifrado configurado (plataforma sin KMS) falla cerrado sin escribir", async () => {
    vi.mocked(obtenerSealer).mockImplementationOnce(() => {
      throw new Error("Cifrado de campos no configurado");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await registrar(entrada())).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.errorGuardar });
    expect(h.fs.commits).toHaveLength(0);
    expect(JSON.stringify(log.mock.calls)).not.toContain(NUMERO);
  });
});

describe("revocarCuentaCobro", () => {
  it("revoca la cuenta activa propia con auditoría; ajena o inexistente responde igual sin escribir", async () => {
    await registrar(entrada());
    const [c] = cuentas();
    h.sesion = sesionReciente(OTRO);
    expect(await revocarCuentaCobro({ cuentaId: c!.id })).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.noEncontrada });
    expect(await revocarCuentaCobro({ cuentaId: "no-existe" })).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.noEncontrada });
    expect(await revocarCuentaCobro({ cuentaId: "../x" })).toEqual({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.noEncontrada });
    expect(h.fs.leer("payoutAccounts", c!.id)).toMatchObject({ estado: "activa" });

    h.sesion = { uid: CAMI, roles: ["freelancer"] }; // revocar no exige reautenticación
    expect(await revocarCuentaCobro({ cuentaId: c!.id })).toEqual({ estado: "ok", mensaje: MENSAJES_CUENTA_COBRO.revocada });
    expect(h.fs.leer("payoutAccounts", c!.id)).toMatchObject({ estado: "revocada" });
    expect(eventos().at(-1)).toMatchObject({ accion: "cuenta_cobro.revocar", resultado: "ok", motivo: "causa=usuario" });
    expect(await vistaCuentaCobro(CAMI)).toBeNull();
    expect(cadenaOk()).toBe(true);
  });

  it("sin sesión redirige al login", async () => {
    h.sesion = null;
    await expect(revocarCuentaCobro({ cuentaId: "x" })).rejects.toThrow("NEXT_REDIRECT");
  });
});

describe("lectura para T-44c", () => {
  it("cuentaActivaDe devuelve la cuenta sin descifrar y datosParaPayout hace ida y vuelta en formato Payku", async () => {
    await registrar(entrada({ bancoCodigo: "0012", numeroCuenta: "000123456789" }));
    const cuenta = await h.fs.db.runTransaction((tx) => cuentaActivaDe(tx as never, CAMI));
    expect(cuenta).not.toBeNull();
    expect(JSON.stringify(cuenta)).not.toContain("123456789");

    const datos = await datosParaPayout(cuenta!);
    const [cuerpo, dv] = RUT_CAMI.split("-") as [string, string];
    expect({ ...datos }).toEqual({
      accountbank_name: NOMBRE,
      accountbank_rut: `${cuerpo}${dv}`,
      accountbank_sbif: "0012",
      accountbank_type: "2",
      accountbank_num: "000123456789",
    });
    expect(datos.accountbank_rut).toMatch(/^\d{7,8}[\dK]$/);
    // Defensa en profundidad: serializarlo o loguearlo no muestra los datos.
    expect(JSON.stringify(datos)).not.toContain("123456789");
    expect(JSON.stringify({ cuenta: datos })).not.toContain(cuerpo);
    const { inspect } = await import("node:util");
    expect(inspect(datos)).not.toContain("123456789");
  });

  it("cuentaActivaDe: null sin cuenta o con la cuenta revocada; datosParaPayout rechaza una revocada", async () => {
    expect(await h.fs.db.runTransaction((tx) => cuentaActivaDe(tx as never, CAMI))).toBeNull();
    await registrar(entrada());
    const [c] = cuentas();
    await revocarCuentaCobro({ cuentaId: c!.id });
    expect(await h.fs.db.runTransaction((tx) => cuentaActivaDe(tx as never, CAMI))).toBeNull();
    await expect(datosParaPayout(PayoutAccountSchema.parse(h.fs.leer("payoutAccounts", c!.id)))).rejects.toThrow(/no está activa/);
  });

  it("un sello copiado a otro documento no abre (AAD = uid + ruta)", async () => {
    await registrar(entrada());
    const [c] = cuentas();
    await expect(datosParaPayout({ ...c!, id: "pa-otro-documento" })).rejects.toThrow();
    await expect(datosParaPayout({ ...c!, ownerUid: OTRO })).rejects.toThrow();
  });

  it("cuentaActivaDe falla cerrado si hay dos cuentas activas", async () => {
    await registrar(entrada());
    const [c] = cuentas();
    h.fs.sembrar("payoutAccounts", "pa-duplicada", { ...c!, id: "pa-duplicada" });
    await expect(h.fs.db.runTransaction((tx) => cuentaActivaDe(tx as never, CAMI))).rejects.toThrow(/varias_activas/);
  });

  it("rutFormatoPayku quita puntos y guion y conserva la K", () => {
    expect(rutFormatoPayku("12.345.678-5")).toBe("123456785");
    const conK = Array.from({ length: 200 }, (_, i) => 10_000_000 + i).find((n) => calcularDv(n) === "K")!;
    expect(rutFormatoPayku(`${conK}-k`)).toBe(`${conK}K`);
    expect(() => rutFormatoPayku("12345678-0")).toThrow();
  });
});
