/**
 * Tests de las lecturas de documentos (DAL) con Firestore en memoria.
 * Se reemplazan sesión y Admin SDK; esquemas y filtros son los reales.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

type Sesion = { uid: string; roles: string[] };

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: null as Sesion | null,
  rutas: [] as (string | undefined)[],
}));

vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async (next?: string) => {
    h.rutas.push(next);
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login" });
    return h.sesion;
  },
}));

const { listarDocumentos, listarObligaciones, listarConsentimientosSii, fechaDeHoy, LIMITE_LECTURA } = await import("./consultas");
const { sembrarConsentimiento } = await import("./consentimiento-prueba");

const UID = "u-camila";
const OTRO = "u-rodrigo";
const T0 = 1_780_000_000_000;

function documento(id: string, ownerUid: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0,
    actualizadoEn: T0,
    tipo: { clase: "dte", codigo: 33 },
    direccion: "emitido",
    folio: id,
    fechaEmision: "2026-10-10",
    contraparteNombre: "Comercial Los Boldos Ltda.",
    neto: 100_000,
    iva: 19_000,
    exento: 0,
    total: 119_000,
    moneda: "CLP",
    estadoPago: "pendiente",
    origen: "mock",
    ...extra,
  };
}

function obligacion(id: string, ownerUid: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0,
    actualizadoEn: T0,
    tipo: "F29",
    descripcion: "IVA del período 2026-10",
    periodo: "2026-10",
    vencimiento: "2026-11-20",
    monto: 50_000,
    estado: "pendiente",
    fuente: "sii.cl (demo)",
    ...extra,
  };
}

beforeEach(() => {
  h.sesion = { uid: UID, roles: ["pyme"] };
  h.rutas = [];
  h.fs = crearFirestoreMemoria({
    taxDocuments: {
      d1: documento("d1", UID, { fechaEmision: "2026-10-01" }),
      d2: documento("d2", UID, { direccion: "recibido", fechaEmision: "2026-10-05", contraparteNombre: "Distribuidora Quillay SpA" }),
      d3: documento("d3", UID, { estadoPago: "pagado", fechaEmision: "2026-09-20" }),
      roto: { ownerUid: UID, folio: "x" }, // no cumple el esquema: se descarta
      ajeno: documento("ajeno", OTRO, { contraparteNombre: "Dato de otra persona" }),
    },
    obligations: {
      o1: obligacion("o1", UID),
      rota: { ownerUid: UID, tipo: "F29" },
      ajena: obligacion("ajena", OTRO),
    },
  });
});

describe("listarDocumentos", () => {
  it("sin sesión rechaza", async () => {
    h.sesion = null;
    await expect(listarDocumentos(UID, {})).rejects.toThrow("NEXT_REDIRECT");
    expect(h.rutas).toEqual(["/documentos"]);
  });

  it("con otro uid rechaza y no lee", async () => {
    await expect(listarDocumentos(OTRO, {})).rejects.toThrow("No autorizado");
  });

  it("solo devuelve documentos válidos del dueño aunque Firestore tenga los de otro", async () => {
    const r = await listarDocumentos(UID, {});
    expect(r.documentos.map((d) => d.id)).toEqual(["d2", "d1", "d3"]); // fecha descendente
    expect(r.documentos.every((d) => d.ownerUid === UID)).toBe(true);
    expect(JSON.stringify(r)).not.toContain("Dato de otra persona");
    expect(r.totalSinFiltrar).toBe(3);
    expect(r.truncado).toBe(false);
  });

  it("filtra en memoria pero el total y el resumen son sobre todos los documentos", async () => {
    const r = await listarDocumentos(UID, { direccion: "recibido" });
    expect(r.documentos.map((d) => d.id)).toEqual(["d2"]);
    expect(r.totalSinFiltrar).toBe(3);
    const todos = await listarDocumentos(UID, {});
    expect(r.resumen).toEqual(todos.resumen);
    expect(r.resumen).toBeDefined();
  });

  it("avisa cuando se alcanza el tope de lectura", async () => {
    h.fs = crearFirestoreMemoria();
    for (let i = 0; i < LIMITE_LECTURA + 5; i++) h.fs.sembrar("taxDocuments", `n${i}`, documento(`n${i}`, UID));
    const r = await listarDocumentos(UID, {});
    expect(r.truncado).toBe(true);
    expect(r.totalSinFiltrar).toBe(LIMITE_LECTURA);
  });
});

describe("listarObligaciones", () => {
  it("sin sesión rechaza", async () => {
    h.sesion = null;
    await expect(listarObligaciones(UID)).rejects.toThrow("NEXT_REDIRECT");
  });

  it("con otro uid rechaza", async () => {
    await expect(listarObligaciones(OTRO)).rejects.toThrow("No autorizado");
  });

  it("solo devuelve obligaciones válidas del dueño", async () => {
    const r = await listarObligaciones(UID);
    expect(r.map((o) => o.id)).toEqual(["o1"]);
    expect(r[0]).toMatchObject({ ownerUid: UID, tipo: "F29", monto: 50_000 });
  });
});

describe("fechaDeHoy", () => {
  it("devuelve la fecha de Chile en formato YYYY-MM-DD", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 11, 1, 2, 0, 0)); // 1 dic 02:00 UTC = 30 nov en Santiago
    expect(await fechaDeHoy()).toBe("2026-11-30");
    vi.useRealTimers();
  });
});

describe("resumen por origen", () => {
  it("la demo y tus archivos del SII no se suman entre sí", async () => {
    h.fs = crearFirestoreMemoria({
      taxDocuments: {
        m1: documento("m1", UID, { origen: "mock", total: 100, neto: 100, iva: 0 }),
        m2: documento("m2", UID, { origen: "mock", direccion: "recibido", total: 50, neto: 50, iva: 0 }),
        r1: documento("r1", UID, { origen: "rcv_archivo", total: 7, neto: 7, iva: 0 }),
        x1: documento("x1", UID, { origen: "manual", total: 3, neto: 3, iva: 0 }),
      },
    });
    const { resumen } = await listarDocumentos(UID, {});
    expect(resumen.demo).toEqual({ porCobrar: 100, documentosPorCobrar: 1, porPagar: 50, documentosPorPagar: 1 });
    expect(resumen.archivo).toEqual({ porCobrar: 7, documentosPorCobrar: 1, porPagar: 0, documentosPorPagar: 0 });
    expect(resumen.otros).toEqual({ porCobrar: 3, documentosPorCobrar: 1, porPagar: 0, documentosPorPagar: 0 });
  });

  it("el filtro de origen separa la lista", async () => {
    h.fs.sembrar("taxDocuments", "r1", documento("r1", UID, { origen: "rcv_archivo" }));
    const r = await listarDocumentos(UID, { origen: "rcv_archivo" });
    expect(r.documentos.map((d) => d.id)).toEqual(["r1"]);
  });
});

describe("listarConsentimientosSii", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 15, 15));
  });

  it("sin sesión o con otro uid rechaza", async () => {
    await expect(listarConsentimientosSii(OTRO)).rejects.toThrow("No autorizado");
    h.sesion = null;
    await expect(listarConsentimientosSii(UID)).rejects.toThrow("NEXT_REDIRECT");
  });

  it("devuelve solo los vigentes y autorizados del dueño, por origen", async () => {
    expect(await listarConsentimientosSii(UID)).toEqual({ mock: null, rcv_archivo: null });
    sembrarConsentimiento(h.fs, UID, "mock", { vigenteHasta: "2027-05-15" });
    sembrarConsentimiento(h.fs, UID, "rcv_archivo", { estado: "revocado" });
    sembrarConsentimiento(h.fs, OTRO, "rcv_archivo");
    expect(await listarConsentimientosSii(UID)).toEqual({ mock: { vigenteHasta: "2027-05-15" }, rcv_archivo: null });
    vi.useRealTimers();
  });
});
