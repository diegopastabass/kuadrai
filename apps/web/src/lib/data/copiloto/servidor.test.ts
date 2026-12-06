/**
 * Bolsa de impuestos y exportación del copiloto (T-25) con Firestore en memoria
 * y la auditoría REAL. Solo se reemplazan la sesión y el Admin SDK.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { COLLECTIONS, SavingsGoalSchema, type AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-camila", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fcopiloto" });
    return h.sesion;
  },
}));

const { guardarBolsaImpuestos, exportarResumenAnualCsv } = await import("./servidor");
const { obtenerCopiloto } = await import("./consultas");
const { AccesoDenegado } = await import("@/lib/data/mis-cuentas/consultas");
const { idBolsa } = await import("./bolsa");

const YO = "u-camila";
const OTRA = "u-otra";
const HOY = "2026-12-05";
const T0 = 1_780_000_000_000;

function recibo(id: string, owner: string, folio: string, fecha: string, bruto: number, conRetencion: boolean): Datos {
  const retencion = Math.round((bruto * 1525) / 10000);
  return { id, ownerUid: owner, creadoEn: T0, actualizadoEn: T0, tipo: "BHE", folio, fechaEmision: fecha, bruto, retencion, liquido: bruto - retencion, tasaBp: 1525, conRetencion, origen: "manual" };
}

const auditoria = (uid: string) =>
  Object.values(h.fs.docs(COLLECTIONS.audit))
    .filter((e) => e.ownerUid === uid)
    .sort((a, b) => String(a.id).localeCompare(String(b.id))) as unknown as AuditEvent[];

beforeEach(() => {
  h.sesion = { uid: YO, roles: ["freelancer"] };
  h.fs = crearFirestoreMemoria({
    receipts: {
      r1: recibo("r1", YO, "11", "2026-11-12", 200_000, false),
      r2: recibo("r2", YO, "12", "2026-12-01", 100_000, false),
      r3: recibo("r3", YO, "13", "2026-12-02", 500_000, true),
      // De otra persona: nunca debe sumar.
      rx: recibo("rx", OTRA, "99", "2026-12-02", 9_000_000, false),
    },
  });
});

describe("guardarBolsaImpuestos", () => {
  it("exige sesión y no escribe nada sin ella", async () => {
    h.sesion = null;
    await expect(guardarBolsaImpuestos({ hoy: HOY })).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });

  it("sin rol freelancer responde amable y no escribe", async () => {
    h.sesion = { uid: YO, roles: ["pyme"] };
    const r = await guardarBolsaImpuestos({ hoy: HOY });
    expect(r.ok).toBe(false);
    expect(h.fs.escriturasEn(COLLECTIONS.savingsGoals)).toHaveLength(0);
    expect(h.fs.escriturasEn(COLLECTIONS.audit)).toHaveLength(0);
  });

  it("crea la meta automática del dueño con su auditoría en la misma transacción", async () => {
    const r = await guardarBolsaImpuestos({ hoy: HOY });
    // Nov: 200.000 × 15,25 % = 30.500; Dic: 100.000 × 15,25 % = 15.250. La ajena no cuenta.
    expect(r).toMatchObject({ ok: true, estado: "creada", meta: 45_750 });
    const doc = SavingsGoalSchema.parse(h.fs.leer(COLLECTIONS.savingsGoals, idBolsa(YO)));
    expect(doc).toMatchObject({ ownerUid: YO, meta: 45_750, acumulado: 0, automatica: "bolsa_impuestos", fechaObjetivo: "2026-12-21" });

    const lote = h.fs.commits.find((c) => c.some((w) => w.col === COLLECTIONS.savingsGoals));
    expect(lote?.every((w) => w.enTransaccion)).toBe(true);
    expect(lote?.some((w) => w.col === COLLECTIONS.audit)).toBe(true);

    const eventos = auditoria(YO);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      accion: "ahorro.bolsa_actualizar",
      actor: { tipo: "usuario", id: YO },
      recurso: { coleccion: COLLECTIONS.savingsGoals, id: idBolsa(YO) },
      resultado: "ok",
      motivo: "bolsa_impuestos:crear",
    });
    // Motivo sin montos ni datos personales.
    expect(eventos[0]?.motivo).not.toMatch(/\d/);
    expect(verificarCadena(eventos).ok).toBe(true);
    expect(auditoria(OTRA)).toHaveLength(0);
  });

  it("actualiza conservando lo apartado; sin cambios no escribe ni audita", async () => {
    await guardarBolsaImpuestos({ hoy: HOY });
    h.fs.sembrar(COLLECTIONS.savingsGoals, idBolsa(YO), { ...h.fs.leer(COLLECTIONS.savingsGoals, idBolsa(YO)), acumulado: 10_000 });
    const sinCambios = await guardarBolsaImpuestos({ hoy: HOY });
    expect(sinCambios).toMatchObject({ ok: true, estado: "sin_cambios" });
    expect(auditoria(YO)).toHaveLength(1);

    h.fs.sembrar(COLLECTIONS.receipts, "r4", recibo("r4", YO, "14", "2026-12-04", 100_000, false));
    const r = await guardarBolsaImpuestos({ hoy: HOY });
    expect(r).toMatchObject({ ok: true, estado: "actualizada", meta: 61_000 });
    expect(h.fs.leer(COLLECTIONS.savingsGoals, idBolsa(YO))).toMatchObject({ meta: 61_000, acumulado: 10_000 });
    const eventos = auditoria(YO);
    expect(eventos.map((e) => e.motivo)).toEqual(["bolsa_impuestos:crear", "bolsa_impuestos:actualizar"]);
    expect(verificarCadena(eventos).ok).toBe(true);
  });

  it("nunca reescribe un documento de otro dueño con el mismo id", async () => {
    h.fs.sembrar(COLLECTIONS.savingsGoals, idBolsa(YO), { id: idBolsa(YO), ownerUid: OTRA, creadoEn: T0, actualizadoEn: T0, nombre: "x", meta: 1, acumulado: 0, automatica: "bolsa_impuestos" });
    const r = await guardarBolsaImpuestos({ hoy: HOY });
    expect(r.ok).toBe(false);
    expect(h.fs.leer(COLLECTIONS.savingsGoals, idBolsa(YO))).toMatchObject({ ownerUid: OTRA, meta: 1 });
    expect(auditoria(YO)).toHaveLength(0);
  });

  it("límite de 30 por hora en rateLimits/{uid}.bolsaImpuestos; sobre el límite no escribe ni audita", async () => {
    for (let i = 0; i < 30; i++) expect((await guardarBolsaImpuestos({ hoy: HOY })).ok).toBe(true);
    expect(h.fs.leer(COLLECTIONS.rateLimits, YO)).toMatchObject({ bolsaImpuestos: { n: 30 } });
    const metas = h.fs.escriturasEn(COLLECTIONS.savingsGoals).length;
    const eventos = auditoria(YO).length;
    const r = await guardarBolsaImpuestos({ hoy: HOY });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.mensaje).toMatch(/Espera un momento/);
    expect(h.fs.escriturasEn(COLLECTIONS.savingsGoals)).toHaveLength(metas);
    expect(auditoria(YO)).toHaveLength(eventos);
    expect(h.fs.leer(COLLECTIONS.rateLimits, YO)).toMatchObject({ bolsaImpuestos: { n: 30 } });
  });
});

describe("obtenerCopiloto", () => {
  it("rechaza un uid que no es el de la sesión", async () => {
    await expect(obtenerCopiloto(OTRA, { hoy: HOY })).rejects.toBeInstanceOf(AccesoDenegado);
  });

  it("devuelve bolsa, calendario y la meta guardada del dueño", async () => {
    const antes = await obtenerCopiloto(YO, { hoy: HOY });
    expect(antes.tipo).toBe("ok");
    if (antes.tipo !== "ok") return;
    expect(antes.bolsaGuardada).toBeNull();
    expect(antes.bolsa.meta).toBe(45_750);
    expect(antes.calendario.length).toBeGreaterThanOrEqual(3);

    await guardarBolsaImpuestos({ hoy: HOY });
    const despues = await obtenerCopiloto(YO, { hoy: HOY });
    expect(despues.tipo === "ok" && despues.bolsaGuardada?.meta).toBe(45_750);
  });
});

describe("exportarResumenAnualCsv", () => {
  it("exige sesión", async () => {
    h.sesion = null;
    await expect(exportarResumenAnualCsv({ hoy: HOY })).rejects.toThrow("NEXT_REDIRECT");
  });

  it("CSV solo con boletas del dueño y auditoría sin datos personales", async () => {
    const r = await exportarResumenAnualCsv({ hoy: HOY });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.nombreArchivo).toBe("kuadrai-resumen-honorarios-2026.csv");
    expect(r.csv).toContain("2026-11;1;200000;0;30500;0;169500;2026-12-21");
    expect(r.csv).not.toContain("9000000");
    const eventos = auditoria(YO);
    expect(eventos.at(-1)).toMatchObject({ accion: "copiloto.exportar_resumen", motivo: "csv:2026", resultado: "ok" });
  });

  it("límite de 10 por hora en rateLimits/{uid}.exportarResumen; sobre el límite no lee ni audita", async () => {
    for (let i = 0; i < 10; i++) expect((await exportarResumenAnualCsv({ hoy: HOY })).ok).toBe(true);
    expect(auditoria(YO)).toHaveLength(10);
    const r = await exportarResumenAnualCsv({ hoy: HOY });
    expect(r).toMatchObject({ ok: false });
    expect(r.ok ? "" : r.mensaje).toMatch(/Espera un momento/);
    expect(auditoria(YO)).toHaveLength(10);
    expect(h.fs.leer(COLLECTIONS.rateLimits, YO)).toMatchObject({ exportarResumen: { n: 10 } });
  });

  it("los contadores de bolsa y exportación son independientes", async () => {
    h.fs.sembrar(COLLECTIONS.rateLimits, YO, { exportarResumen: { ventanaInicio: Date.now(), n: 10 } });
    expect((await exportarResumenAnualCsv({ hoy: HOY })).ok).toBe(false);
    expect((await guardarBolsaImpuestos({ hoy: HOY })).ok).toBe(true);
    expect(h.fs.leer(COLLECTIONS.rateLimits, YO)).toMatchObject({ exportarResumen: { n: 10 }, bolsaImpuestos: { n: 1 } });
  });
});
