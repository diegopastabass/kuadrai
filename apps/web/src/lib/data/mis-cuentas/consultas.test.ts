/**
 * Tests de la lectura de "Mis cuentas" (patrón DAL) con Firestore en memoria:
 * exige sesión del dueño, rechaza el uid ajeno, responde amable sin rol
 * freelancer y nunca mezcla documentos de otro usuario.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-diego", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
}));

vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login" });
    return h.sesion;
  },
}));

const { obtenerMisCuentas, AccesoDenegado } = await import("./consultas");

const YO = "u-diego";
const OTRA = "u-otra";
const T0 = 1_780_000_000_000;
const HOY = "2026-12-05";
const SELLADO = { v: 1, ct: "Y3Q=", iv: "aXY=", tag: "dGFn", wrappedDek: "ZGVr", kmsKeyVersion: "1" };
const base = (id: string, ownerUid: string) => ({ id, ownerUid, creadoEn: T0, actualizadoEn: T0 });

function bhe(id: string, ownerUid: string, folio: string, fecha: string, total: number, extra: Record<string, unknown> = {}) {
  return {
    ...base(id, ownerUid),
    tipo: { clase: "honorarios", codigo: "BHE" },
    direccion: "emitido",
    folio,
    fechaEmision: fecha,
    contraparteNombre: "Austral SpA",
    neto: total,
    iva: 0,
    exento: 0,
    total,
    moneda: "CLP",
    estadoPago: "pendiente",
    origen: "mock",
    ...extra,
  };
}

function acuerdo(id: string, ownerUid: string, extra: Record<string, unknown> = {}) {
  return {
    ...base(id, ownerUid),
    freelancerUid: ownerUid,
    clienteId: "cp-austral",
    servicio: "Desarrollo web",
    tarifa: { unidad: "dia", monto: 85_000 },
    periodo: { desde: "2026-09-01", hasta: "2026-12-31" },
    diasHabilesSolamente: true,
    permiteMedioDia: true,
    permiteHorasExtra: false,
    clienteRetiene: true,
    requiereBte: false,
    estado: "activo",
    origen: "manual",
    ...extra,
  };
}

const servicio = (id: string, ownerUid: string, agreementId: string, fecha: string) => ({ ...base(id, ownerUid), agreementId, fecha, cantidad: 1, estado: "confirmado" });

beforeEach(() => {
  h.sesion = { uid: YO, roles: ["freelancer"] };
  h.fs = crearFirestoreMemoria({
    taxDocuments: {
      "tax-yo": bhe("tax-yo", YO, "101", "2026-12-02", 100_000, { contraparteId: "cp-austral" }),
      "tax-ajeno": bhe("tax-ajeno", OTRA, "999", "2026-12-02", 5_000_000, { contraparteId: "cp-austral" }),
      "tax-roto": { ...base("tax-roto", YO), tipo: { clase: "honorarios", codigo: "BHE" }, total: "mucho" },
    },
    receipts: {
      "rcpt-yo": { ...base("rcpt-yo", YO), tipo: "BHE", folio: "200", fechaEmision: "2026-11-20", agreementId: "agr-yo", periodo: { desde: "2026-11-02", hasta: "2026-11-06" }, bruto: 425_000, retencion: 64_813, liquido: 360_187, tasaBp: 1525, conRetencion: true, origen: "mock" },
      "rcpt-ajeno": { ...base("rcpt-ajeno", OTRA), tipo: "BHE", folio: "201", fechaEmision: "2026-12-01", bruto: 1_000_000, retencion: 152_500, liquido: 847_500, tasaBp: 1525, conRetencion: false, origen: "mock" },
    },
    obligations: {
      "obl-yo": { ...base("obl-yo", YO), tipo: "F29", descripcion: "Declaración mensual", periodo: "2026-11", vencimiento: "2026-12-21", monto: 0, estado: "pendiente", fuente: "test" },
      "obl-ajena": { ...base("obl-ajena", OTRA), tipo: "giro", descripcion: "Giro ajeno", vencimiento: "2026-12-10", monto: 300_000, estado: "pendiente", fuente: "test" },
    },
    agreements: {
      "agr-yo": acuerdo("agr-yo", YO),
      "agr-ajeno": acuerdo("agr-ajeno", OTRA),
      // Documento mío pero donde no soy la freelancer: no cuenta.
      "agr-raro": acuerdo("agr-raro", YO, { freelancerUid: OTRA }),
    },
    services: {
      "svc-cubierto": servicio("svc-cubierto", YO, "agr-yo", "2026-11-03"),
      "svc-sin-boleta": servicio("svc-sin-boleta", YO, "agr-yo", "2026-11-30"),
      "svc-ajeno": servicio("svc-ajeno", OTRA, "agr-yo", "2026-11-27"),
      "svc-raro": servicio("svc-raro", YO, "agr-raro", "2026-11-27"),
    },
    counterparties: {
      "cp-austral": { ...base("cp-austral", YO), nombre: "Austral SpA", tipo: "pyme", retieneHonorarios: true, rutSealed: SELLADO, rutIndex: "a".repeat(64) },
      "cp-ajena": { ...base("cp-ajena", OTRA), nombre: "Ajena", tipo: "pyme", retieneHonorarios: false },
    },
  });
});

describe("obtenerMisCuentas", () => {
  it("arma el resumen solo con documentos del dueño", async () => {
    const r = await obtenerMisCuentas(YO, { hoy: HOY });
    if (r.tipo !== "ok") throw new Error("esperaba ok");
    expect(r.truncado).toBe(false);
    expect(r.resumen.delMes).toMatchObject({ bruto: 100_000, retenidoPorClientes: 15_250, cantidadBoletas: 1 });
    expect(r.resumen.delAnio).toMatchObject({ bruto: 525_000, retenidoPorClientes: 15_250 + 64_813, aPagarPorTi: 0 });
    expect(r.resumen.boletasDelAnio.map((b) => b.folio)).toEqual(["101", "200"]);
    // Impaga 101 (líquido 84.750) + 1 día confirmado sin boleta (85.000 − 12.963).
    expect(r.resumen.porCobrar).toMatchObject({ boletasImpagas: 84_750, cantidadServiciosSinBoleta: 1, serviciosSinBoletaARecibir: 72_037 });
    expect(r.resumen.pasos.some((p) => p.id === "obl:obl-yo")).toBe(true);
  });

  it("no filtra montos, folios ni obligaciones de otro usuario ni campos sellados", async () => {
    const r = await obtenerMisCuentas(YO, { hoy: HOY });
    const json = JSON.stringify(r);
    for (const ajeno of ["BHE:999", "5000000", "BHE:201", "Giro ajeno", "obl-ajena", "rutSealed", "wrappedDek"]) expect(json).not.toContain(ajeno);
  });

  it("rechaza un uid que no es el de la sesión y no lee nada", async () => {
    await expect(obtenerMisCuentas(OTRA, { hoy: HOY })).rejects.toBeInstanceOf(AccesoDenegado);
  });

  it("sin sesión, propaga la redirección de requerirSesion", async () => {
    h.sesion = null;
    await expect(obtenerMisCuentas(YO, { hoy: HOY })).rejects.toThrow("NEXT_REDIRECT");
  });

  it("sin rol freelancer responde sin_rol, sin resumen", async () => {
    h.sesion = { uid: YO, roles: ["pyme"] };
    expect(await obtenerMisCuentas(YO, { hoy: HOY })).toEqual({ tipo: "sin_rol" });
  });

  it("la otra persona ve solo lo suyo", async () => {
    h.sesion = { uid: OTRA, roles: ["freelancer"] };
    const r = await obtenerMisCuentas(OTRA, { hoy: HOY });
    if (r.tipo !== "ok") throw new Error("esperaba ok");
    expect(r.resumen.boletasDelAnio.map((b) => b.folio).sort()).toEqual(["201", "999"]);
    // La 999 la retiene el cliente (según SU acuerdo); la 201 no tuvo retención.
    expect(r.resumen.delAnio).toMatchObject({ bruto: 6_000_000, retenidoPorClientes: 762_500, aPagarPorTi: 152_500, porConfirmar: 0 });
    expect(JSON.stringify(r)).not.toContain("BHE:101");
    expect(JSON.stringify(r)).not.toContain("BHE:200");
  });
});
