/**
 * Server Actions de razón social con Firestore en memoria, auditoría REAL,
 * sellador y blind index REALES en modo emulador (KEK y pepper de prueba).
 * Solo se reemplazan la sesión y el Admin SDK. Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aadPara, blindIndexRut, verificarCadena } from "@kuadrai/crypto";
import { calcularDv, CounterpartySchema, ResultadoRazonSocialSchema, type AuditEvent, type SealedBox } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-cami", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fboletas%2Fnueva" });
    return h.sesion;
  },
}));
// Real por defecto; un test hace fallar el sellador (plataforma sin KMS).
vi.mock("@/lib/crypto/sealer", async (original) => {
  const real = await original<typeof import("@/lib/crypto/sealer")>();
  return { ...real, obtenerSealer: vi.fn(real.obtenerSealer) };
});

const { buscarRazonSocial, confirmarRazonSocial } = await import("./acciones");
const { obtenerSealer, pepperBlindIndex } = await import("@/lib/crypto/sealer");
const { LIMITE_RAZON_SOCIAL } = await import("./limite");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_A = rut(76543210);
const RUT_B = rut(77111222);
const conPuntos = (r: string) => {
  const [c, dv] = r.split("-") as [string, string];
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5)}-${dv}`;
};
const dvMalo = (r: string) => {
  const [c, dv] = r.split("-") as [string, string];
  return `${c}-${dv === "0" ? "1" : "0"}`;
};
const idx = (r: string) => blindIndexRut(r, pepperBlindIndex());

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
}

const contraparte = (id: string, ownerUid: string, r: string, nombre: string, extra: Datos = {}): Datos => ({
  id,
  ownerUid,
  creadoEn: T0 - 1000,
  actualizadoEn: T0 - 1000,
  nombre,
  tipo: "pyme",
  retieneHonorarios: true,
  rutIndex: idx(r),
  ...extra,
});

const documento = (id: string, ownerUid: string, r: string, contraparteNombre: string, extra: Datos = {}): Datos => ({
  id,
  ownerUid,
  creadoEn: T0 - 500,
  actualizadoEn: T0 - 500,
  tipo: { clase: "dte", codigo: 33 },
  direccion: "recibido",
  folio: id,
  fechaEmision: "2026-11-02",
  contraparteNombre,
  rutIndex: idx(r),
  neto: 1000,
  iva: 190,
  exento: 0,
  total: 1190,
  moneda: "CLP",
  estadoPago: "pendiente",
  origen: "rcv_archivo",
  ...extra,
});

function eventos(): AuditEvent[] {
  return (Object.values(h.fs.docs("audit")) as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));
}

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
beforeEach(() => {
  vi.setSystemTime(T0);
  entornoEmulador();
  h.sesion = { uid: "u-cami", roles: ["freelancer"] };
  h.fs = crearFirestoreMemoria();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => vi.useRealTimers());

describe("buscarRazonSocial", () => {
  it("sin sesión redirige al login y no toca Firestore", async () => {
    h.sesion = null;
    await expect(buscarRazonSocial({ rut: RUT_A })).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });

  it("rechaza campos extra y tipos inválidos (strictObject)", async () => {
    expect(await buscarRazonSocial({ rut: RUT_A, ownerUid: "otro" })).toMatchObject({ ok: false });
    expect(await buscarRazonSocial({ rut: 123 })).toMatchObject({ ok: false });
    expect(await buscarRazonSocial(null)).toMatchObject({ ok: false });
    expect(h.fs.commits).toHaveLength(0);
  });

  it("RUT con módulo 11 inválido: error de validación sin consultar ni consumir el límite", async () => {
    const r = await buscarRazonSocial({ rut: dvMalo(RUT_A) });
    expect(r).toEqual({ ok: false, mensaje: "El RUT no es válido: revisa el dígito verificador.", campo: "rut" });
    expect(h.fs.leer("rateLimits", "u-cami")).toBeUndefined();
  });

  it("combina contraparte (fantasía) y RCV (razón social) del dueño y respeta el contrato", async () => {
    h.fs.sembrar("counterparties", "cp1", contraparte("cp1", "u-cami", RUT_A, "Café Don Pepe"));
    h.fs.sembrar("taxDocuments", "d1", documento("d1", "u-cami", RUT_A, "INVERSIONES PEPE LTDA."));
    const r = await buscarRazonSocial({ rut: conPuntos(RUT_A) });
    expect(r.ok && r.encontrado).toBe(true);
    if (!r.ok || !r.encontrado) throw new Error("esperaba resultado");
    expect(ResultadoRazonSocialSchema.parse(r.resultado)).toEqual(r.resultado);
    expect(r.resultado).toMatchObject({ rut: RUT_A, razonSocial: "INVERSIONES PEPE LTDA.", fuente: "documento_rcv" });
    expect(r.resultado.avisos.join(" ")).toMatch(/fantasía/);
  });

  it("documentos emitidos de otro origen cuentan; recibidos que no son del RCV no", async () => {
    h.fs.sembrar("taxDocuments", "e1", documento("e1", "u-cami", RUT_A, "Austral SpA", { origen: "manual", direccion: "emitido" }));
    h.fs.sembrar("taxDocuments", "m1", documento("m1", "u-cami", RUT_A, "OTRA COSA SPA", { origen: "mock", direccion: "recibido" }));
    const r = await buscarRazonSocial({ rut: RUT_A });
    if (!r.ok || !r.encontrado) throw new Error("esperaba resultado");
    expect(r.resultado).toMatchObject({ razonSocial: "AUSTRAL SPA", fuente: "documento_emitido", avisos: [] });
  });

  it("avisa si hay dos razones sociales distintas para el mismo RUT", async () => {
    h.fs.sembrar("counterparties", "cp1", contraparte("cp1", "u-cami", RUT_A, "Austral SpA"));
    h.fs.sembrar("taxDocuments", "d1", documento("d1", "u-cami", RUT_A, "AUSTRAL LIMITADA"));
    const r = await buscarRazonSocial({ rut: RUT_A });
    if (!r.ok || !r.encontrado) throw new Error("esperaba resultado");
    expect(r.resultado.avisos.some((a) => a.includes("dos razones sociales distintas"))).toBe(true);
  });

  it("nunca usa datos de otro usuario ni de otro RUT; sin coincidencias dice 'no encontrado'", async () => {
    h.fs.sembrar("counterparties", "ajena", contraparte("ajena", "u-otro", RUT_A, "Ajena SpA"));
    h.fs.sembrar("taxDocuments", "otroRut", documento("otroRut", "u-cami", RUT_B, "Vecina SpA"));
    const r = await buscarRazonSocial({ rut: RUT_A });
    expect(r).toEqual({ ok: true, encontrado: false, rut: RUT_A });
    expect(JSON.stringify(r)).not.toContain(RUT_B);
    expect(JSON.stringify(r)).not.toContain("Ajena");
  });

  it("rate limit de 30 por minuto en rateLimits/{uid}.razonSocial, con merge sin pisar otros campos", async () => {
    h.fs.sembrar("rateLimits", "u-cami", { siiSync: { ventanaInicio: T0 - 5, n: 1 } });
    for (let i = 0; i < LIMITE_RAZON_SOCIAL.max; i++) expect((await buscarRazonSocial({ rut: RUT_A })).ok).toBe(true);
    const r = await buscarRazonSocial({ rut: RUT_A });
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperaba rechazo");
    expect(r.mensaje).toMatch(/Espera un momento/);
    expect(h.fs.leer("rateLimits", "u-cami")).toEqual({ siiSync: { ventanaInicio: T0 - 5, n: 1 }, razonSocial: { ventanaInicio: T0, n: 30 } });
    vi.setSystemTime(T0 + 60_000);
    expect((await buscarRazonSocial({ rut: RUT_A })).ok).toBe(true);
  });

  it("si falla Firestore responde un mensaje genérico (falla cerrado)", async () => {
    h.fs.fallarProximoCommit(new Error("UNAVAILABLE"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await buscarRazonSocial({ rut: RUT_A })).toEqual({ ok: false, mensaje: "No pudimos buscar la razón social. Inténtalo de nuevo en un momento." });
  });
});

describe("confirmarRazonSocial", () => {
  it("crea la contraparte con RUT sellado (AAD uid + ruta), blind index y auditoría en la misma transacción", async () => {
    const r = await confirmarRazonSocial({ rut: conPuntos(RUT_A), razonSocial: "  Comercial   Austral SpA " });
    expect(r).toMatchObject({ ok: true, razonSocial: "COMERCIAL AUSTRAL SPA" });
    if (!r.ok) throw new Error("esperaba ok");
    const doc = h.fs.leer("counterparties", r.contraparteId)!;
    expect(CounterpartySchema.parse(doc)).toMatchObject({ ownerUid: "u-cami", nombre: "COMERCIAL AUSTRAL SPA", rutIndex: idx(RUT_A), tipo: "pyme", retieneHonorarios: true });
    expect(JSON.stringify(doc)).not.toContain(RUT_A.split("-")[0]);
    const abierto = await obtenerSealer().open(doc.rutSealed as SealedBox, aadPara("u-cami", `counterparties/${r.contraparteId}`));
    expect(abierto).toBe(RUT_A);
    await expect(obtenerSealer().open(doc.rutSealed as SealedBox, aadPara("u-otro", `counterparties/${r.contraparteId}`))).rejects.toThrow();

    const lote = h.fs.commits.at(-1)!;
    expect(lote.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "counterparties"]);
    const [ev] = eventos();
    expect(ev).toMatchObject({ accion: "contraparte.razon_social.confirmar", resultado: "ok", recurso: { coleccion: "counterparties", id: r.contraparteId } });
    expect(ev!.motivo).toBe("operacion=crear fuente=usuario sufijo_legal=si");
    expect(JSON.stringify(ev)).not.toMatch(/AUSTRAL|76543210/i);
    const cabeza = h.fs.leer("auditHeads", "u-cami") as { hash: string };
    expect(verificarCadena(eventos(), { cabezaEsperada: cabeza.hash }).ok).toBe(true);
  });

  it("después de confirmar, la búsqueda la sugiere desde la contraparte", async () => {
    await confirmarRazonSocial({ rut: RUT_A, razonSocial: "Comercial Austral SpA" });
    const r = await buscarRazonSocial({ rut: RUT_A });
    if (!r.ok || !r.encontrado) throw new Error("esperaba resultado");
    expect(r.resultado).toMatchObject({ razonSocial: "COMERCIAL AUSTRAL SPA", fuente: "contraparte" });
  });

  it("actualiza la contraparte existente del usuario sin duplicarla y sin re-sellar su RUT", async () => {
    const selloPrevio = await obtenerSealer().seal(RUT_A, aadPara("u-cami", "counterparties/cp1"));
    h.fs.sembrar("counterparties", "cp1", contraparte("cp1", "u-cami", RUT_A, "Café Don Pepe", { rutSealed: selloPrevio }));
    h.fs.sembrar("counterparties", "ajena", contraparte("ajena", "u-otro", RUT_A, "Ajena SpA"));
    const r = await confirmarRazonSocial({ rut: RUT_A, razonSocial: "Inversiones Pepe Ltda." });
    expect(r).toMatchObject({ ok: true, contraparteId: "cp1" });
    expect(h.fs.leer("counterparties", "cp1")).toMatchObject({ nombre: "INVERSIONES PEPE LTDA.", rutSealed: selloPrevio, actualizadoEn: T0, creadoEn: T0 - 1000 });
    expect(h.fs.leer("counterparties", "ajena")).toMatchObject({ nombre: "Ajena SpA" });
    expect(Object.keys(h.fs.docs("counterparties"))).toHaveLength(2);
    expect(eventos()[0]!.motivo).toBe("operacion=actualizar fuente=usuario sufijo_legal=si");
  });

  it("si la contraparte existente no tenía RUT sellado, lo sella con su propia ruta", async () => {
    h.fs.sembrar("counterparties", "cp9", contraparte("cp9", "u-cami", RUT_A, "Panadería"));
    await confirmarRazonSocial({ rut: RUT_A, razonSocial: "Panadería La Espiga" });
    const doc = h.fs.leer("counterparties", "cp9")!;
    expect(await obtenerSealer().open(doc.rutSealed as SealedBox, aadPara("u-cami", "counterparties/cp9"))).toBe(RUT_A);
    expect(eventos()[0]!.motivo).toBe("operacion=actualizar fuente=usuario sufijo_legal=no");
  });

  it("confirmar dos veces el mismo RUT no duplica la contraparte", async () => {
    await confirmarRazonSocial({ rut: RUT_A, razonSocial: "Austral SpA" });
    await confirmarRazonSocial({ rut: RUT_A, razonSocial: "Austral Ltda." });
    const docs = Object.values(h.fs.docs("counterparties"));
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ nombre: "AUSTRAL LTDA." });
  });

  it("valida RUT, nombre y campos extra sin escribir nada", async () => {
    expect(await confirmarRazonSocial({ rut: dvMalo(RUT_A), razonSocial: "Austral SpA" })).toMatchObject({ ok: false, campo: "rut" });
    expect(await confirmarRazonSocial({ rut: RUT_A, razonSocial: "  x " })).toMatchObject({ ok: false, campo: "razonSocial" });
    expect(await confirmarRazonSocial({ rut: RUT_A, razonSocial: "Austral SpA", ownerUid: "u-otro" })).toMatchObject({ ok: false });
    expect(await confirmarRazonSocial({ rut: RUT_A, razonSocial: "x".repeat(500) })).toMatchObject({ ok: false });
    expect(h.fs.commits).toHaveLength(0);
  });

  it("sin cifrado configurado (plataforma sin KMS) falla cerrado sin escribir la contraparte", async () => {
    vi.mocked(obtenerSealer).mockImplementationOnce(() => {
      throw new Error("Cifrado de campos no configurado");
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await confirmarRazonSocial({ rut: RUT_A, razonSocial: "Austral SpA" });
    expect(r).toEqual({ ok: false, mensaje: "No pudimos guardar la razón social. Inténtalo de nuevo en un momento." });
    expect(h.fs.docs("counterparties")).toEqual({});
    expect(h.fs.docs("audit")).toEqual({});
  });
});
