/**
 * crearPerfil / obtenerEstadoPerfil (T-55) con Firestore en memoria, auditoría
 * REAL y sellador y blind index REALES en modo emulador (KEK y pepper de prueba).
 * Solo se reemplazan la sesión, el Admin SDK y Auth. Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aadPara, blindIndexRut, verificarCadena } from "@kuadrai/crypto";
import { calcularDv, UserProfileSchema, type AuditEvent, type SealedBox } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";
import { buscarDatosSensibles, llamadasDeConsola } from "@/test/datos-sensibles";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-nueva", roles: [] } as { uid: string; roles: string[] } | null,
  claims: {} as Record<string, Record<string, unknown> | undefined>,
  fallarClaims: false,
}));
vi.mock("@/lib/firebase/admin", () => ({
  firestoreAdmin: () => h.fs.db,
  appAdmin: () => ({}),
  authAdmin: () => ({
    getUser: async (uid: string) => ({ uid, customClaims: h.claims[uid] }),
    setCustomUserClaims: vi.fn(async (uid: string, c: Record<string, unknown>) => {
      if (h.fallarClaims) throw Object.assign(new Error("auth/internal"), { name: "FirebaseAuthError" });
      h.claims[uid] = c;
    }),
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login" });
    return h.sesion;
  },
}));

const { crearPerfil } = await import("./acciones");
const { obtenerEstadoPerfil } = await import("./consultas");
const { MENSAJES_PERFIL } = await import("./esquemas");
const { LIMITE_CREAR_PERFIL } = await import("./politica");
const { obtenerSealer, pepperBlindIndex } = await import("@/lib/crypto/sealer");

const T0 = Date.parse("2026-12-06T15:00:00Z");
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_A = rut(15432987);
const RUT_SEED = rut(16111222);
const NOMBRE = "Camila Rojas Prueba";
const conPuntos = (r: string) => {
  const [c, dv] = r.split("-") as [string, string];
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5)}-${dv}`;
};
const dvMalo = (r: string) => {
  const [c, dv] = r.split("-") as [string, string];
  return `${c}-${dv === "0" ? "1" : "0"}`;
};
const idx = (r: string) => blindIndexRut(r, pepperBlindIndex());

const entrada = (extra: Datos = {}): Datos => ({
  nombreVisible: NOMBRE,
  rol: "freelancer",
  tipoContribuyente: "persona_natural",
  llevaContabilidad: false,
  inicioActividades: true,
  rut: conPuntos(RUT_A),
  aceptaPrivacidad: true,
  versionPrivacidad: "2026-12-v1",
  ...extra,
});

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  vi.stubEnv("KUADRAI_REGISTRO_ABIERTO", "");
}

function eventos(ownerUid?: string): AuditEvent[] {
  return (Object.values(h.fs.docs("audit")) as AuditEvent[])
    .filter((e) => !ownerUid || e.ownerUid === ownerUid)
    .sort((a, b) => a.id.localeCompare(b.id));
}

const perfilSeed = (uid: string, r: string, roles = ["pyme"]): Datos => ({
  uid,
  roles,
  nombreVisible: "Pyme Seed",
  tipoContribuyente: "empresa",
  llevaContabilidad: true,
  inicioActividades: true,
  rutIndex: idx(r),
  creadoEn: T0 - 10_000,
});

let espias: Array<ReturnType<typeof vi.spyOn>>;

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
beforeEach(() => {
  vi.setSystemTime(T0);
  entornoEmulador();
  h.sesion = { uid: "u-nueva", roles: [] };
  h.claims = {};
  h.fallarClaims = false;
  h.fs = crearFirestoreMemoria();
  espias = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => vi.useRealTimers());

describe("crearPerfil", () => {
  it("sin sesión redirige al login y no toca Firestore", async () => {
    h.sesion = null;
    await expect(crearPerfil(entrada())).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });

  it("en la nube sin KUADRAI_REGISTRO_ABIERTO: registro cerrado, sin escrituras ni claims", async () => {
    vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("K_SERVICE", "kuadrai-web");
    vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
    expect(await crearPerfil(entrada())).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.registroCerrado });
    expect(h.fs.commits).toHaveLength(0);
    expect(h.claims["u-nueva"]).toBeUndefined();
  });

  it("crea el perfil, el registro del RUT, la auditoría y los claims; pide renovar la sesión", async () => {
    h.claims["u-nueva"] = { otro: "x" };
    const r = await crearPerfil(entrada());
    expect(r).toEqual({ ok: true, renovarSesion: true, mensaje: MENSAJES_PERFIL.creado });

    const perfil = UserProfileSchema.parse(h.fs.leer("users", "u-nueva"));
    expect(perfil).toMatchObject({
      uid: "u-nueva",
      roles: ["freelancer"],
      nombreVisible: NOMBRE,
      tipoContribuyente: "persona_natural",
      rutIndex: idx(RUT_A),
      creadoEn: T0,
      privacidad: { version: "2026-12-v1", aceptadaEn: T0 },
    });
    expect(h.fs.leer("rutRegistrados", idx(RUT_A))).toEqual({ uid: "u-nueva", creadoEn: T0 });
    // Conserva los otros claims.
    expect(h.claims["u-nueva"]).toEqual({ otro: "x", roles: ["freelancer"] });

    const evs = eventos("u-nueva");
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ accion: "perfil.crear", resultado: "ok", recurso: { coleccion: "users", id: "u-nueva" } });
    expect(verificarCadena(evs)).toEqual({ ok: true });
  });

  it("sella el RUT normalizado con AAD = uid + users/{uid} (otra ruta o uid no abre)", async () => {
    await crearPerfil(entrada());
    const caja = h.fs.leer("users", "u-nueva")?.rutSealed as SealedBox;
    const sealer = obtenerSealer();
    await expect(sealer.open(caja, aadPara("u-nueva", "users/u-nueva"))).resolves.toBe(RUT_A);
    await expect(sealer.open(caja, aadPara("u-otra", "users/u-nueva"))).rejects.toThrow();
    await expect(sealer.open(caja, aadPara("u-nueva", "counterparties/u-nueva"))).rejects.toThrow();
  });

  it("sanea el nombre (control, bidi y ancho cero) antes de guardarlo", async () => {
    await crearPerfil(entrada({ nombreVisible: "  Cami​‮ la\u0007  " }));
    expect(h.fs.leer("users", "u-nueva")?.nombreVisible).toBe("Cami la");
  });

  it("nombre vacío tras sanear: error en el campo", async () => {
    expect(await crearPerfil(entrada({ nombreVisible: "​‮ " }))).toEqual({
      ok: false,
      mensaje: MENSAJES_PERFIL.nombreVacio,
      campo: "nombreVisible",
    });
  });

  it("rechaza el rol \"contador\" (y cualquier otro) sin escribir nada", async () => {
    for (const rol of ["contador", "admin", ["contador"]]) {
      expect(await crearPerfil(entrada({ rol }))).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.rolInvalido, campo: "rol" });
    }
    expect(h.fs.commits).toHaveLength(0);
    expect(h.claims["u-nueva"]).toBeUndefined();
  });

  it("rechaza campos extra (p. ej. roles o uid) y entradas que no son objeto", async () => {
    expect(await crearPerfil(entrada({ roles: ["contador"] }))).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.entradaInvalida });
    expect(await crearPerfil(entrada({ uid: "otro" }))).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.entradaInvalida });
    expect(await crearPerfil(null)).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.entradaInvalida });
    expect(h.fs.commits).toHaveLength(0);
  });

  it("exige aceptar la privacidad con una versión", async () => {
    for (const extra of [{ aceptaPrivacidad: false }, { aceptaPrivacidad: "true" }, { versionPrivacidad: "" }, { versionPrivacidad: "v 1<script>" }]) {
      const r = await crearPerfil(entrada(extra));
      expect(r).toMatchObject({ ok: false, mensaje: MENSAJES_PERFIL.privacidad });
    }
    expect(h.fs.commits).toHaveLength(0);
  });

  it("RUT inválido (módulo 11, formato, 0-0): error en el campo sin consumir el límite", async () => {
    for (const r of [dvMalo(RUT_A), "abc", "0-0", "1".repeat(25)]) {
      expect(await crearPerfil(entrada({ rut: r }))).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.rutInvalido, campo: "rut" });
    }
    expect(h.fs.commits).toHaveLength(0);
  });

  it("auditoría T-55: con roles previos (p. ej. contador) y sin perfil, no se registra ni pierde el rol", async () => {
    h.claims["u-nueva"] = { roles: ["contador"] };
    expect(await crearPerfil(entrada())).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.error });
    expect(h.fs.leer("users", "u-nueva")).toBeUndefined();
    expect(h.claims["u-nueva"]).toEqual({ roles: ["contador"] });
    expect(eventos("u-nueva")).toEqual([expect.objectContaining({ accion: "perfil.crear", resultado: "rechazado", motivo: "claims_previos" })]);
  });

  it("auditoría T-55: solo se acepta la versión vigente del aviso de privacidad", async () => {
    const r = await crearPerfil(entrada({ versionPrivacidad: "v999" }));
    expect(r).toMatchObject({ ok: false, mensaje: MENSAJES_PERFIL.privacidad });
    expect(h.fs.leer("users", "u-nueva")).toBeUndefined();
  });

  it("RUT ya registrado por otro uid (registro): mensaje genérico, sin perfil ni claims", async () => {
    h.fs.sembrar("rutRegistrados", idx(RUT_A), { uid: "u-duena", creadoEn: T0 - 1 });
    const r = await crearPerfil(entrada({ rut: RUT_A }));
    expect(r).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.rutNoDisponible, campo: "rut" });
    expect(JSON.stringify(r)).not.toContain("u-duena");
    expect(h.fs.leer("users", "u-nueva")).toBeUndefined();
    expect(h.fs.leer("rutRegistrados", idx(RUT_A))).toEqual({ uid: "u-duena", creadoEn: T0 - 1 });
    expect(h.claims["u-nueva"]).toBeUndefined();
    expect(eventos("u-nueva")).toEqual([expect.objectContaining({ accion: "perfil.crear", resultado: "rechazado", motivo: "rut_no_disponible" })]);
    expect(eventos("u-duena")).toHaveLength(0);
  });

  it("RUT de un perfil del seed (sin registro): mismo mensaje genérico", async () => {
    h.fs.sembrar("users", "u-seed", perfilSeed("u-seed", RUT_SEED));
    const r = await crearPerfil(entrada({ rut: conPuntos(RUT_SEED) }));
    expect(r).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.rutNoDisponible, campo: "rut" });
    expect(h.fs.leer("users", "u-nueva")).toBeUndefined();
    expect(h.fs.leer("rutRegistrados", idx(RUT_SEED))).toBeUndefined();
  });

  it("perfil existente: no se sobrescribe (ni RUT ni nombre ni rol) y no se crea registro", async () => {
    const previo = perfilSeed("u-nueva", RUT_SEED);
    h.fs.sembrar("users", "u-nueva", previo);
    h.claims["u-nueva"] = { roles: ["pyme"] };
    h.sesion = { uid: "u-nueva", roles: ["pyme"] };
    const r = await crearPerfil(entrada({ rol: "freelancer" }));
    expect(r).toEqual({ ok: true, renovarSesion: false, mensaje: MENSAJES_PERFIL.yaExiste });
    expect(h.fs.leer("users", "u-nueva")).toEqual(previo);
    expect(h.fs.leer("rutRegistrados", idx(RUT_A))).toBeUndefined();
    expect(h.claims["u-nueva"]).toEqual({ roles: ["pyme"] });
  });

  it("perfil existente sin claims: re-aplica los roles DEL PERFIL (no los de la entrada) y audita", async () => {
    h.fs.sembrar("users", "u-nueva", perfilSeed("u-nueva", RUT_SEED, ["pyme"]));
    h.claims["u-nueva"] = { demo: true };
    const r = await crearPerfil(entrada({ rol: "freelancer" }));
    expect(r).toEqual({ ok: true, renovarSesion: true, mensaje: MENSAJES_PERFIL.yaExiste });
    expect(h.claims["u-nueva"]).toEqual({ demo: true, roles: ["pyme"] });
    expect(eventos("u-nueva")).toEqual([expect.objectContaining({ accion: "perfil.roles.reaplicar", resultado: "ok" })]);
  });

  it("si fallan los claims tras crear, reintentar recupera sin duplicar el perfil", async () => {
    h.fallarClaims = true;
    expect(await crearPerfil(entrada())).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.errorClaims });
    expect(h.fs.leer("users", "u-nueva")).toBeDefined();
    h.fallarClaims = false;
    expect(await crearPerfil(entrada())).toEqual({ ok: true, renovarSesion: true, mensaje: MENSAJES_PERFIL.yaExiste });
    expect(h.claims["u-nueva"]).toEqual({ roles: ["freelancer"] });
    expect(h.fs.escriturasEn("users")).toHaveLength(1);
  });

  it("claims ya puestos pero sesión vieja sin roles: pide renovar sin tocar los claims", async () => {
    h.fs.sembrar("users", "u-nueva", perfilSeed("u-nueva", RUT_SEED, ["pyme"]));
    h.claims["u-nueva"] = { roles: ["pyme"] };
    expect(await crearPerfil(entrada())).toEqual({ ok: true, renovarSesion: true, mensaje: MENSAJES_PERFIL.yaExiste });
    expect(eventos("u-nueva")).toHaveLength(0);
  });

  it(`límite de ${LIMITE_CREAR_PERFIL.max} intentos cada 24 h por uid (frena el oráculo de RUT)`, async () => {
    h.fs.sembrar("rutRegistrados", idx(RUT_A), { uid: "u-duena", creadoEn: 1 });
    for (let i = 0; i < LIMITE_CREAR_PERFIL.max; i++) {
      expect(await crearPerfil(entrada({ rut: RUT_A }))).toMatchObject({ mensaje: MENSAJES_PERFIL.rutNoDisponible });
    }
    expect(await crearPerfil(entrada({ rut: RUT_A }))).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.limite });
    // Ni con un RUT libre: el límite va antes de la transacción.
    expect(await crearPerfil(entrada({ rut: RUT_SEED }))).toEqual({ ok: false, mensaje: MENSAJES_PERFIL.limite });
    expect(h.fs.leer("users", "u-nueva")).toBeUndefined();
    // Otro uid no comparte el contador.
    h.sesion = { uid: "u-otra", roles: [] };
    expect(await crearPerfil(entrada({ rut: RUT_SEED }))).toMatchObject({ ok: true });
    // Pasadas 24 h se libera.
    vi.setSystemTime(T0 + LIMITE_CREAR_PERFIL.ventanaMs);
    h.sesion = { uid: "u-nueva", roles: [] };
    expect(await crearPerfil(entrada({ rut: rut(17222333) }))).toMatchObject({ ok: true });
  });

  it("el RUT y el nombre no aparecen en logs, auditoría ni resultados (también con errores)", async () => {
    const resultados: unknown[] = [];
    resultados.push(await crearPerfil(entrada()));
    h.sesion = { uid: "u-otra", roles: [] };
    resultados.push(await crearPerfil(entrada())); // RUT tomado
    h.sesion = { uid: "u-tercera", roles: [] };
    h.fallarClaims = true;
    resultados.push(await crearPerfil(entrada({ rut: RUT_SEED })));
    h.fallarClaims = false;
    h.fs.fallarProximoCommit(new Error(`contención ${RUT_A}`));
    h.sesion = { uid: "u-cuarta", roles: [] };
    resultados.push(await crearPerfil(entrada({ rut: rut(18333444) })));

    const hallazgos = buscarDatosSensibles([...resultados, eventos(), llamadasDeConsola(espias)], {
      literales: [RUT_A, RUT_SEED, conPuntos(RUT_A), NOMBRE],
    });
    expect(hallazgos).toEqual([]);
  });
});

describe("obtenerEstadoPerfil", () => {
  it("sin perfil ni roles, registro abierto en el emulador", async () => {
    expect(await obtenerEstadoPerfil()).toEqual({ tienePerfil: false, tieneRoles: false, registroAbierto: true });
  });

  it("con perfil y roles; en la nube con la variable sigue abierto, sin ella cerrado", async () => {
    h.fs.sembrar("users", "u-nueva", perfilSeed("u-nueva", RUT_SEED));
    h.sesion = { uid: "u-nueva", roles: ["pyme"] };
    vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("K_SERVICE", "kuadrai-web");
    vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
    expect(await obtenerEstadoPerfil()).toEqual({ tienePerfil: true, tieneRoles: true, registroAbierto: false });
    vi.stubEnv("KUADRAI_REGISTRO_ABIERTO", "1");
    expect(await obtenerEstadoPerfil()).toEqual({ tienePerfil: true, tieneRoles: true, registroAbierto: true });
  });
});
