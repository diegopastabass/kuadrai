/**
 * Tests de la Server Action `sincronizarSii` con Firestore en memoria y el
 * registrador REAL de auditoría (cadena verificada con `verificarCadena`).
 * Se reemplazan sesión, Admin SDK y `next/cache`; el conector es el
 * MockSiiAdapter real con latencia 0.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import type { AuditEvent, SiiConnector } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

type Sesion = { uid: string; roles: string[] };

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: null as Sesion | null,
  opcionesSii: {} as Record<string, unknown>,
  conector: null as unknown,
  refresh: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));
vi.mock("@kuadrai/integrations/sii", async (importOriginal) => {
  const m = await importOriginal<typeof import("@kuadrai/integrations/sii")>();
  return {
    ...m,
    crearSiiConnector: (env: Record<string, string | undefined>, op: Record<string, unknown>) =>
      (h.conector as SiiConnector | null) ?? m.crearSiiConnector(env, { ...op, latenciaMs: 0, ...h.opcionesSii }),
  };
});

const { sincronizarSii } = await import("./acciones");
const { sembrarConsentimiento } = await import("./consentimiento-prueba");

const UID = "u-camila";
const T0 = Date.UTC(2026, 10, 15, 15, 0, 0); // 2026-11-15 12:00 en Santiago

const auditoria = () => (Object.values(h.fs.docs("audit")) as unknown as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));
const deUid = (col: string, uid = UID) => Object.values(h.fs.docs(col)).filter((d) => d.ownerUid === uid);

function cadenaValida(uid = UID): boolean {
  const eventos = auditoria().filter((e) => e.ownerUid === uid);
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string } | undefined;
  return verificarCadena(eventos, cabeza ? { cabezaEsperada: cabeza.hash } : {}).ok;
}

beforeAll(() => {
  vi.stubEnv("KUADRAI_SII_ADAPTER", "");
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

beforeEach(() => {
  h.fs = crearFirestoreMemoria();
  // Caso feliz: consentimiento SII demo autorizado y vigente.
  sembrarConsentimiento(h.fs, UID, "mock");
  h.sesion = { uid: UID, roles: ["pyme"] };
  h.opcionesSii = {};
  h.conector = null;
  h.refresh.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.stubEnv("KUADRAI_SII_ADAPTER", "");
});

describe("sincronizarSii: sesión", () => {
  it("sin sesión rechaza (redirige) y no escribe nada", async () => {
    h.sesion = null;
    await expect(sincronizarSii()).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });
});

describe("sincronizarSii: guardado", () => {
  it("documentos, obligaciones y la auditoría sii.sincronizar quedan en el mismo lote", async () => {
    const r = await sincronizarSii();
    expect(r.ok).toBe(true);
    expect(r.mensaje).toMatch(/^Listo: \d+ documentos \(\d+ nuevos\) y \d+ obligaciones \(\d+ nuevas\)/);
    expect(h.refresh).toHaveBeenCalledTimes(1);

    // Lote 1: rate limit. Lote 2: todo lo demás junto.
    expect(h.fs.commits).toHaveLength(2);
    expect(h.fs.commits[0]!.map((w) => w.col)).toEqual(["rateLimits"]);
    const lote = h.fs.commits[1]!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["taxDocuments", "obligations", "audit", "auditHeads"]));
    expect(lote.every((w) => w.enTransaccion)).toBe(true);

    const docs = deUid("taxDocuments");
    const obls = deUid("obligations");
    expect(docs.length).toBeGreaterThan(0);
    expect(obls.length).toBeGreaterThan(0);
    for (const d of [...docs, ...obls]) expect(d).toMatchObject({ ownerUid: UID, creadoEn: T0, actualizadoEn: T0 });

    const eventos = auditoria();
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ ownerUid: UID, accion: "sii.sincronizar", resultado: "ok", recurso: { coleccion: "taxDocuments", id: "sii-mock" } });
    expect(cadenaValida()).toBe(true);
  });

  it("el motivo de auditoría no lleva PII (solo origen, fechas y conteos)", async () => {
    await sincronizarSii();
    const docs = deUid("taxDocuments");
    const motivo = auditoria()[0]!.motivo!;
    expect(motivo).toMatch(/^origen=mock desde=2026-09-01 hasta=2026-11-30 documentos=\d+ nuevos=\d+ obligaciones=\d+ nuevas=\d+$/);
    expect(motivo).toContain(`documentos=${docs.length} nuevos=${docs.length}`);
    for (const d of docs) {
      expect(motivo).not.toContain(String(d.contraparteNombre));
      expect(motivo).not.toContain(`=${String(d.folio)} `);
    }
    expect(motivo).not.toContain(UID);
  });

  it("sincronizar dos veces no duplica y reporta 0 nuevos", async () => {
    await sincronizarSii();
    const docs1 = h.fs.docs("taxDocuments");
    const obls1 = h.fs.docs("obligations");

    vi.setSystemTime(T0 + 31_000);
    const r = await sincronizarSii();
    expect(r.ok).toBe(true);
    expect(r.mensaje).toMatch(/\(0 nuevos\).*\(0 nuevas\)/);

    const docs2 = h.fs.docs("taxDocuments");
    const obls2 = h.fs.docs("obligations");
    expect(Object.keys(docs2).sort()).toEqual(Object.keys(docs1).sort());
    expect(Object.keys(obls2).sort()).toEqual(Object.keys(obls1).sort());
    // creadoEn se conserva, actualizadoEn avanza.
    for (const [id, d] of Object.entries(docs2)) expect(d).toMatchObject({ creadoEn: docs1[id]!.creadoEn, actualizadoEn: T0 + 31_000 });

    const eventos = auditoria();
    expect(eventos).toHaveLength(2);
    expect(eventos[1]!.motivo).toMatch(/nuevos=0 obligaciones=\d+ nuevas=0$/);
    expect(cadenaValida()).toBe(true);
  });

  it("no duplica el F29 que ya existe con otro id (p. ej. del seed) y no lo pisa", async () => {
    // Descubre qué F29 genera el mock en el rango.
    await sincronizarSii();
    const f29 = deUid("obligations").find((o) => o.tipo === "F29")!;
    expect(f29).toBeDefined();

    const seed: Datos = { ...f29, id: "seed-f29", monto: 1, creadoEn: 1, actualizadoEn: 1 };
    h.fs = crearFirestoreMemoria({
      obligations: {
        "seed-f29": seed,
        // Mismo tipo y período pero de OTRO dueño: no debe bloquear al usuario.
        "ajena-f29": { ...f29, id: "ajena-f29", ownerUid: "u-otra" },
      },
    });
    sembrarConsentimiento(h.fs, UID, "mock");
    const r = await sincronizarSii();
    expect(r.ok).toBe(true);

    const mismos = deUid("obligations").filter((o) => o.tipo === "F29" && o.periodo === f29.periodo);
    expect(mismos.map((o) => o.id)).toEqual(["seed-f29"]);
    expect(h.fs.leer("obligations", "seed-f29")).toEqual(seed);
    expect(h.fs.escriturasEn("obligations").some((w) => w.id === "seed-f29" || w.id === "ajena-f29")).toBe(false);
    // Los demás F29 del rango sí se guardan.
    expect(deUid("obligations").filter((o) => o.tipo === "F29").length).toBeGreaterThanOrEqual(1);
  });

  it("conserva el estadoPago ya registrado por la conciliación", async () => {
    await sincronizarSii();
    const [id, doc] = Object.entries(h.fs.docs("taxDocuments")).find(([, d]) => d.estadoPago !== "pagado_parcial")!;
    h.fs.sembrar("taxDocuments", id, { ...doc, estadoPago: "pagado_parcial" });

    vi.setSystemTime(T0 + 60_000);
    expect((await sincronizarSii()).ok).toBe(true);
    expect(h.fs.leer("taxDocuments", id)).toMatchObject({ estadoPago: "pagado_parcial", creadoEn: T0, actualizadoEn: T0 + 60_000 });
  });

  it("si el guardado falla (id de otro dueño), no escribe nada y audita resultado error", async () => {
    await sincronizarSii();
    const [id, doc] = Object.entries(h.fs.docs("taxDocuments"))[0]!;
    h.fs.sembrar("taxDocuments", id, { ...doc, ownerUid: "u-otra" });
    const antes = { docs: h.fs.docs("taxDocuments"), obls: h.fs.docs("obligations") };
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.setSystemTime(T0 + 31_000);
    const r = await sincronizarSii();
    expect(r).toEqual({ ok: false, mensaje: "No pudimos guardar los documentos. Inténtalo de nuevo." });
    expect(h.fs.docs("taxDocuments")).toEqual(antes.docs);
    expect(h.fs.docs("obligations")).toEqual(antes.obls);
    expect(errorLog).toHaveBeenCalledWith("sincronizarSii: fallo al guardar", "ConflictoDeDuenoError");
    errorLog.mockRestore();

    const ultimo = auditoria().at(-1)!;
    expect(ultimo).toMatchObject({ accion: "sii.sincronizar", resultado: "error", motivo: "codigo=guardar" });
    expect(cadenaValida()).toBe(true);
    // El lote del error de auditoría no trae documentos.
    expect(h.fs.commits.at(-1)!.map((w) => w.col).sort()).toEqual(["audit", "auditHeads"]);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("si la transacción no confirma, audita resultado error", async () => {
    const db = h.fs.db;
    const original = db.runTransaction.bind(db);
    let n = 0;
    db.runTransaction = (async (fn: Parameters<typeof original>[0]) => {
      n += 1;
      if (n === 2) h.fs.fallarProximoCommit(new Error("ABORTED"));
      return original(fn);
    }) as typeof db.runTransaction;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const r = await sincronizarSii();
    expect(r.ok).toBe(false);
    expect(deUid("taxDocuments")).toHaveLength(0);
    expect(deUid("obligations")).toHaveLength(0);
    expect(auditoria()).toHaveLength(1);
    expect(auditoria()[0]).toMatchObject({ resultado: "error", motivo: "codigo=guardar" });
    vi.mocked(console.error).mockRestore();
  });

  it("acepta los perfiles freelancer y sin rol", async () => {
    sembrarConsentimiento(h.fs, "u-paula", "mock");
    sembrarConsentimiento(h.fs, "u-sin-rol", "mock");
    h.sesion = { uid: "u-paula", roles: ["freelancer"] };
    expect((await sincronizarSii()).ok).toBe(true);
    expect(deUid("taxDocuments", "u-paula").length).toBeGreaterThan(0);

    h.sesion = { uid: "u-sin-rol", roles: [] };
    expect((await sincronizarSii()).ok).toBe(true);
    expect(deUid("taxDocuments", "u-sin-rol").length).toBeGreaterThan(0);
  });
});

describe("sincronizarSii: errores del conector", () => {
  it.each([
    ["timeout", /no respondió a tiempo/],
    ["mantencion", /mantención/],
    ["formato_invalido", /formato que no reconocemos/],
  ] as const)("SII no disponible (%s): mensaje amable y auditoría con el código", async (codigo, mensaje) => {
    h.opcionesSii = { error: codigo };
    const r = await sincronizarSii();
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(mensaje);
    expect(deUid("taxDocuments")).toHaveLength(0);
    expect(auditoria()).toHaveLength(1);
    expect(auditoria()[0]).toMatchObject({ accion: "sii.sincronizar", resultado: "error", motivo: `codigo=${codigo}`, recurso: { id: "sii-mock" } });
    expect(cadenaValida()).toBe(true);
  });

  it("proveedor no configurado", async () => {
    vi.stubEnv("KUADRAI_SII_ADAPTER", "proveedor");
    const r = await sincronizarSii();
    expect(r).toEqual({ ok: false, mensaje: "El conector con el SII no está configurado. Usa la demo o sube tu archivo del RCV." });
    expect(auditoria()[0]).toMatchObject({ resultado: "error", motivo: "codigo=proveedor_no_configurado", recurso: { id: "sii-proveedor" } });
  });

  it("error inesperado del conector: mensaje genérico y codigo=error", async () => {
    h.conector = {
      nombre: "mock",
      listarDocumentos: async () => {
        throw new Error("algo con datos internos");
      },
      listarObligaciones: async () => [],
    };
    const r = await sincronizarSii();
    expect(r).toEqual({ ok: false, mensaje: "No pudimos sincronizar. Inténtalo de nuevo." });
    expect(auditoria()[0]).toMatchObject({ resultado: "error", motivo: "codigo=error" });
    expect(JSON.stringify(auditoria())).not.toContain("datos internos");
  });

  it("si además falla la auditoría del error, igual responde", async () => {
    h.opcionesSii = { error: "timeout" };
    const db = h.fs.db;
    const original = db.runTransaction.bind(db);
    let n = 0;
    db.runTransaction = (async (fn: Parameters<typeof original>[0]) => {
      n += 1;
      if (n === 2) throw new Error("caída");
      return original(fn);
    }) as typeof db.runTransaction;
    const r = await sincronizarSii();
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/no respondió/);
    expect(auditoria()).toHaveLength(0);
  });
});

describe("sincronizarSii: límite de frecuencia", () => {
  it("permite 1 sincronización cada 30 s en rateLimits/{uid}.siiSync sin pisar otros campos", async () => {
    const otros = { rcvUpload: { ventanaInicio: T0 - 1000, n: 3 }, crearCobro: { ventanaInicio: 5, n: 2 } };
    h.fs.sembrar("rateLimits", UID, otros);

    expect((await sincronizarSii()).ok).toBe(true);
    expect(h.fs.leer("rateLimits", UID)).toEqual({ ...otros, siiSync: { ventanaInicio: T0, n: 1 } });

    vi.setSystemTime(T0 + 29_000);
    const bloqueada = await sincronizarSii();
    expect(bloqueada).toEqual({ ok: false, mensaje: "Espera un momento: podrás intentarlo de nuevo en 1 segundos." });
    // Bloqueada: no audita ni escribe documentos ni cambia el contador.
    expect(auditoria()).toHaveLength(1);
    expect(h.fs.leer("rateLimits", UID)).toEqual({ ...otros, siiSync: { ventanaInicio: T0, n: 1 } });

    vi.setSystemTime(T0 + 30_000);
    expect((await sincronizarSii()).ok).toBe(true);
    expect(h.fs.leer("rateLimits", UID)).toEqual({ ...otros, siiSync: { ventanaInicio: T0 + 30_000, n: 1 } });
    // Las escrituras del límite son con merge y solo de su campo.
    for (const w of h.fs.escriturasEn("rateLimits")) {
      expect(w.merge).toBe(true);
      expect(Object.keys(w.datos!)).toEqual(["siiSync"]);
    }
  });

  it("el límite es por uid", async () => {
    expect((await sincronizarSii()).ok).toBe(true);
    sembrarConsentimiento(h.fs, "u-rodrigo", "mock");
    h.sesion = { uid: "u-rodrigo", roles: ["pyme"] };
    expect((await sincronizarSii()).ok).toBe(true);
  });

  it("si el límite no se puede consultar, falla cerrado", async () => {
    const db = h.fs.db;
    db.runTransaction = (async () => {
      throw new Error("sin conexión");
    }) as typeof db.runTransaction;
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await sincronizarSii();
    expect(r).toEqual({ ok: false, mensaje: "No pudimos procesar tu solicitud. Inténtalo de nuevo en un momento." });
    expect(errorLog).toHaveBeenCalledWith("documentos: fallo del límite de frecuencia", "Error");
    errorLog.mockRestore();
    expect(h.fs.commits).toHaveLength(0);
  });
});

describe("sincronizarSii: consentimiento", () => {
  const MENSAJE = "Para traer los datos de demostración, primero acepta el consentimiento de esta sección.";

  it.each([
    ["sin consentimiento", () => h.fs.sembrar("consents", `cons-${UID}-mock`, { ownerUid: "nadie" })],
    ["revocado", () => sembrarConsentimiento(h.fs, UID, "mock", { estado: "revocado", revocadoEn: 2 })],
    ["vencido", () => sembrarConsentimiento(h.fs, UID, "mock", { vigenteHasta: "2026-11-14" })],
    ["solo el del RCV (otro origen)", () => {
      sembrarConsentimiento(h.fs, UID, "mock", { estado: "rechazado" });
      sembrarConsentimiento(h.fs, UID, "rcv_archivo");
    }],
    ["solo el de otro dueño", () => {
      sembrarConsentimiento(h.fs, UID, "mock", { estado: "revocado" });
      sembrarConsentimiento(h.fs, "u-otra", "mock");
    }],
  ])("%s → rechaza, no trae nada, no gasta el límite y audita el rechazo", async (_caso, preparar) => {
    preparar();
    const r = await sincronizarSii();
    expect(r).toEqual({ ok: false, mensaje: MENSAJE });
    expect(deUid("taxDocuments")).toHaveLength(0);
    expect(deUid("obligations")).toHaveLength(0);
    expect(h.fs.leer("rateLimits", UID)).toBeUndefined();
    expect(auditoria()).toHaveLength(1);
    expect(auditoria()[0]).toMatchObject({ accion: "sii.sincronizar", resultado: "rechazado", motivo: "codigo=sin_consentimiento" });
    expect(cadenaValida()).toBe(true);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("vigente hasta hoy (incluido) sí permite", async () => {
    sembrarConsentimiento(h.fs, UID, "mock", { vigenteHasta: "2026-11-15" });
    expect((await sincronizarSii()).ok).toBe(true);
  });

  it("si se revoca entre el prechequeo y el guardado, la transacción lo detecta y no escribe", async () => {
    const db = h.fs.db;
    const original = db.runTransaction.bind(db);
    let n = 0;
    db.runTransaction = (async (fn: Parameters<typeof original>[0]) => {
      n += 1;
      // 1: límite de frecuencia. 2: guardado → justo antes, se revoca.
      if (n === 2) sembrarConsentimiento(h.fs, UID, "mock", { estado: "revocado", revocadoEn: 3 });
      return original(fn);
    }) as typeof db.runTransaction;

    const r = await sincronizarSii();
    expect(r).toEqual({ ok: false, mensaje: MENSAJE });
    expect(deUid("taxDocuments")).toHaveLength(0);
    expect(deUid("obligations")).toHaveLength(0);
    expect(auditoria()).toHaveLength(1);
    expect(auditoria()[0]).toMatchObject({ resultado: "rechazado", motivo: "codigo=sin_consentimiento" });
  });
});
