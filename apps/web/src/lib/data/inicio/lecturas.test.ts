/**
 * T-59: lecturas livianas de Inicio. Firestore en memoria (cuenta lecturas
 * facturables); se reemplazan la sesión y el Admin SDK. La cuenta de cobro y
 * los permisos de finanzas abiertas se reusan de su sección y aquí se simulan.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-cami", roles: ["pyme"] } as { uid: string; roles: string[] } | null,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login" });
    return h.sesion;
  },
}));
vi.mock("@/lib/data/cuenta-cobro/servidor", () => ({ vistaCuentaCobro: async () => null }));
vi.mock("@/lib/data/finanzas-abiertas/consentimientos", () => ({ listarConsentimientos: async () => [] }));

const L = await import("./lecturas");
const { obtenerResumenInicio } = await import("./consultas");

const UID = "u-cami";
const OTRO = "u-otro";
const T0 = Date.parse("2026-12-01T12:00:00Z");

function cobro(id: string, extra: Datos = {}, ownerUid = UID): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0,
    actualizadoEn: T0,
    referencia: `KUA-${id.toUpperCase().padEnd(6, "X").slice(0, 6)}`,
    provider: "mock",
    monto: 10_000,
    asunto: `Cobro ${id}`,
    estado: "enviado",
    origen: { tipo: "manual", id },
    ...extra,
  };
}

function conciliacion(id: string, estado: string, extra: Datos = {}, ownerUid = UID): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0,
    actualizadoEn: T0,
    movementIds: [`m-${id}`],
    objetivos: [{ tipo: "charge", id: `c-${id}`, montoAplicado: 1_000 }],
    confianza: 97,
    justificacion: ["calza"],
    origen: "auto",
    estado,
    ...extra,
  };
}

function movimiento(id: string, fecha: string, ownerUid = UID): Datos {
  return { id, ownerUid, creadoEn: T0, actualizadoEn: T0, fecha, monto: 1_000, glosaEnmascarada: "TRANSF", banco: "Banco Demo", cartolaId: "k1", estado: "conciliado" };
}

function libreta(id: string, saldo: number, extra: Datos = {}, ownerUid = UID): Datos {
  return { id, ownerUid, creadoEn: T0, actualizadoEn: T0, clienteId: `cl-${id}`, clienteNombre: `Cliente ${id}`, saldo, movimientos: [], ...extra };
}

function obligacion(id: string, estado: string, vencimiento: string, ownerUid = UID): Datos {
  return { id, ownerUid, creadoEn: T0, actualizadoEn: T0, tipo: "F29", descripcion: `F29 ${id}`, vencimiento, monto: 5_000, estado, fuente: "SII" };
}

beforeEach(() => {
  h.sesion = { uid: UID, roles: ["pyme"] };
  h.fs = crearFirestoreMemoria();
});

describe("leerCobrosInicio", () => {
  it("trae solo abiertos y borradores del dueño, más recientes primero", async () => {
    h.fs.sembrar("charges", "a", cobro("a", { estado: "pendiente", creadoEn: T0 + 1 }));
    h.fs.sembrar("charges", "b", cobro("b", { estado: "borrador", creadoEn: T0 + 2 }));
    h.fs.sembrar("charges", "c", cobro("c", { estado: "conciliado" }));
    h.fs.sembrar("charges", "x", cobro("x", {}, OTRO));
    h.fs.sembrar("charges", "roto", { ownerUid: UID, estado: "enviado", monto: "mucho" });
    const r = await L.leerCobrosInicio(UID);
    expect(r.cobros).toEqual([
      { id: "b", asunto: "Cobro b", monto: 10_000, estado: "borrador" },
      { id: "a", asunto: "Cobro a", monto: 10_000, estado: "pendiente" },
    ]);
    expect(r.parcial).toBe(false);
  });

  it("al llegar al tope marca parcial", async () => {
    for (let i = 0; i < L.TOPE_COBROS_INICIO + 5; i++) h.fs.sembrar("charges", `c${i}`, cobro(`c${i}`));
    const r = await L.leerCobrosInicio(UID);
    expect(r.cobros).toHaveLength(L.TOPE_COBROS_INICIO);
    expect(r.parcial).toBe(true);
  });
});

describe("leerVentasInicio", () => {
  it("cuenta ventas por chat del dueño y las que esperan pago", async () => {
    h.fs.sembrar("charges", "v1", cobro("v1", { origen: { tipo: "venta_chat", id: "v1" }, estado: "pendiente" }));
    h.fs.sembrar("charges", "v2", cobro("v2", { origen: { tipo: "venta_chat", id: "v2" }, estado: "enviado" }));
    h.fs.sembrar("charges", "v3", cobro("v3", { origen: { tipo: "venta_chat", id: "v3" }, estado: "conciliado" }));
    h.fs.sembrar("charges", "m1", cobro("m1"));
    h.fs.sembrar("charges", "vx", cobro("vx", { origen: { tipo: "venta_chat", id: "vx" } }, OTRO));
    expect(await L.leerVentasInicio(UID)).toEqual({ total: 3, porPagar: 2 });
  });
});

describe("leerConciliacionesInicio", () => {
  it("suma confirmadas, cuenta propuestas y trae fecha y asunto solo de las candidatas", async () => {
    h.fs.sembrar("reconciliations", "r1", conciliacion("r1", "confirmado", { actualizadoEn: T0 + 1 }));
    h.fs.sembrar("reconciliations", "r2", conciliacion("r2", "confirmado", { actualizadoEn: T0 + 2, movementIds: ["m-r2", "m-r1"] }));
    h.fs.sembrar("reconciliations", "p1", conciliacion("p1", "propuesto"));
    h.fs.sembrar("reconciliations", "p2", conciliacion("p2", "propuesto"));
    h.fs.sembrar("reconciliations", "z1", conciliacion("z1", "rechazado"));
    h.fs.sembrar("reconciliations", "o1", conciliacion("o1", "confirmado", {}, OTRO));
    h.fs.sembrar("reconciliations", "o2", conciliacion("o2", "propuesto", {}, OTRO));
    h.fs.sembrar("bankMovements", "m-r1", movimiento("m-r1", "2026-11-10"));
    h.fs.sembrar("bankMovements", "m-r2", movimiento("m-r2", "2026-11-20"));
    h.fs.sembrar("charges", "c-r1", cobro("c-r1", { asunto: "Taza", estado: "conciliado" }));
    h.fs.sembrar("charges", "c-r2", cobro("c-r2", { asunto: "Ajeno" }, OTRO));
    const r = await L.leerConciliacionesInicio(UID);
    expect(r.porRevisar).toBe(2);
    expect(r.parcial).toBe(false);
    expect(r.confirmadas).toHaveLength(2);
    expect(r.confirmadas.reduce((s, c) => s + c.conciliacion.objetivos[0]!.montoAplicado, 0)).toBe(2_000);
    const r2 = r.confirmadas.find((c) => c.conciliacion.actualizadoEn === T0 + 2);
    expect(r2?.movimientos.map((m) => m.fecha).sort()).toEqual(["2026-11-10", "2026-11-20"]);
    // El asunto de un cobro ajeno no se expone.
    expect(r.asuntos).toEqual([{ id: "c-r1", asunto: "Taza" }]);
  });

  it("lee movimientos solo de las candidatas a lo último cuadrado y marca parcial al tope", async () => {
    for (let i = 0; i < L.TOPE_CONFIRMADAS_INICIO + 3; i++) {
      h.fs.sembrar("reconciliations", `r${i}`, conciliacion(`r${i}`, "confirmado", { actualizadoEn: T0 + i }));
      h.fs.sembrar("bankMovements", `m-r${i}`, movimiento(`m-r${i}`, "2026-11-01"));
    }
    h.fs.reiniciarLecturas();
    const r = await L.leerConciliacionesInicio(UID);
    expect(r.parcial).toBe(true);
    expect(r.confirmadas.filter((c) => c.movimientos.length > 0)).toHaveLength(L.CANDIDATOS_ULTIMOS);
    // 200 confirmadas + 1 count + 10 movimientos + 10 cobros (inexistentes).
    expect(h.fs.lecturas).toBe(L.TOPE_CONFIRMADAS_INICIO + 1 + 2 * L.CANDIDATOS_ULTIMOS);
  });
});

describe("leerFiadoInicio", () => {
  it("descuenta solo los cobros de fiado pagados o conciliados de cada libreta", async () => {
    h.fs.sembrar("ledgers", "l1", libreta("l1", 20_000, { tope: 30_000 }));
    h.fs.sembrar("ledgers", "l2", libreta("l2", 5_000));
    h.fs.sembrar("ledgers", "lx", libreta("lx", 99_000, {}, OTRO));
    h.fs.sembrar("charges", "f1", cobro("f1", { origen: { tipo: "fiado", id: "l1" }, estado: "pagado", monto: 3_000 }));
    h.fs.sembrar("charges", "f2", cobro("f2", { origen: { tipo: "fiado", id: "l1" }, estado: "enviado", monto: 4_000 }));
    h.fs.sembrar("charges", "f3", cobro("f3", { origen: { tipo: "fiado", id: "l2" }, estado: "conciliado", monto: 1_000 }));
    h.fs.sembrar("charges", "fx", cobro("fx", { origen: { tipo: "fiado", id: "l1" }, estado: "pagado", monto: 9_000 }, OTRO));
    const r = await L.leerFiadoInicio(UID);
    expect([...r].sort((a, b) => a.clienteNombre.localeCompare(b.clienteNombre))).toEqual([
      { clienteNombre: "Cliente l1", tope: 30_000, saldo: { saldo: 17_000 }, saldoConfiable: true },
      { clienteNombre: "Cliente l2", saldo: { saldo: 4_000 }, saldoConfiable: true },
    ]);
  });
});

describe("leerObligacionesInicio", () => {
  it("trae solo las no pagadas del dueño", async () => {
    h.fs.sembrar("obligations", "o1", obligacion("o1", "pendiente", "2026-12-20"));
    h.fs.sembrar("obligations", "o2", obligacion("o2", "vencida", "2026-11-20"));
    h.fs.sembrar("obligations", "o3", obligacion("o3", "pagada", "2026-10-20"));
    h.fs.sembrar("obligations", "ox", obligacion("ox", "pendiente", "2026-12-01", OTRO));
    const r = await L.leerObligacionesInicio(UID);
    expect(r.map((o) => o.descripcion).sort()).toEqual(["F29 o1", "F29 o2"]);
    expect(r[0]).toEqual({ tipo: "F29", descripcion: expect.any(String), vencimiento: expect.any(String), monto: 5_000, estado: expect.any(String) });
  });
});

describe("conteos", () => {
  it("alertas abiertas y retenciones activas, solo del dueño", async () => {
    const alerta = (estado: string, activa: boolean, ownerUid = UID) => ({ ownerUid, estado, retencion: { activa, desde: T0, alcance: ["mandatos"] } });
    h.fs.sembrar("alerts", "a1", alerta("abierta", true));
    h.fs.sembrar("alerts", "a2", alerta("abierta", false));
    h.fs.sembrar("alerts", "a3", alerta("no_reconocida", true));
    h.fs.sembrar("alerts", "a4", alerta("descartada", false));
    h.fs.sembrar("alerts", "ax", alerta("abierta", true, OTRO));
    expect(await L.leerAlertasInicio(UID)).toEqual({ abiertas: 2, retenciones: 2 });
  });

  it("pagos preparados en estado listo y registros de honorarios", async () => {
    const pp = (ownerUid: string, estado: string, chargeId: string) => ({ ownerUid, estado, chargeId, cobradorId: "u-free" });
    h.fs.sembrar("preparedPayments", "p1", pp(UID, "listo", "c1"));
    h.fs.sembrar("preparedPayments", "p2", pp(UID, "bloqueado", "c2"));
    h.fs.sembrar("preparedPayments", "px", pp(OTRO, "listo", "c1"));
    // Auditoría T-59: ya pagado por el link (cobro pagado), con payout activo, o cobro de otro cobrador → no cuentan.
    h.fs.sembrar("preparedPayments", "p3", pp(UID, "listo", "c3"));
    h.fs.sembrar("preparedPayments", "p4", pp(UID, "listo", "c4"));
    h.fs.sembrar("preparedPayments", "p5", pp(UID, "listo", "c5"));
    h.fs.sembrar("preparedPayments", "p6", pp(UID, "listo", "c6"));
    h.fs.sembrar("charges", "c1", { ownerUid: "u-free", estado: "pendiente" });
    h.fs.sembrar("charges", "c3", { ownerUid: "u-free", estado: "pagado" });
    h.fs.sembrar("charges", "c4", { ownerUid: "u-free", estado: "enviado" });
    h.fs.sembrar("payouts", "p4", { estado: "en_proceso" });
    h.fs.sembrar("charges", "c5", { ownerUid: "u-otro", estado: "pendiente" });
    h.fs.sembrar("charges", "c6", { ownerUid: "u-free", estado: "enviado" });
    h.fs.sembrar("payouts", "p6", { estado: "fallido" });
    h.fs.sembrar("services", "s1", { ownerUid: UID, estado: "registrado" });
    h.fs.sembrar("services", "s2", { ownerUid: UID, estado: "registrado" });
    h.fs.sembrar("services", "s3", { ownerUid: UID, estado: "enviado" });
    h.fs.sembrar("services", "s4", { ownerUid: UID, estado: "confirmado" });
    h.fs.sembrar("services", "sx", { ownerUid: OTRO, estado: "enviado" });
    expect(await L.leerPagosInicio(UID)).toEqual({ preparados: 2 });
    expect(await L.leerHonorariosInicio(UID)).toEqual({ porEnviar: 2, porConfirmar: 1 });
  });
});

describe("obtenerResumenInicio", () => {
  it("rechaza un uid que no es el de la sesión", async () => {
    await expect(obtenerResumenInicio(OTRO)).rejects.toThrow("No autorizado");
  });

  it("una fuente que falla queda sin dato y el resto sigue", async () => {
    h.fs.sembrar("charges", "a", cobro("a", { estado: "pendiente", monto: 18_000 }));
    h.fs.sembrar("obligations", "o1", obligacion("o1", "pendiente", "2026-12-20"));
    h.fs.fallarConsultasEn("reconciliations");
    h.fs.fallarConsultasEn("alerts");
    const r = await obtenerResumenInicio(UID);
    expect(r.cuadrado).toBeNull();
    expect(r.accesos.alertas.texto).toBe("Sin dato por ahora");
    expect(r.sinAlertasNiPagos).toBeNull();
    expect(r.porCobrar).toEqual({ monto: 18_000, cantidad: 1, borradores: { monto: 0, cantidad: 0 }, parcial: false });
    expect(r.fisco).not.toBe("sin_dato");
  });

  it("propaga el tope de cobros como parcial", async () => {
    for (let i = 0; i < L.TOPE_COBROS_INICIO; i++) h.fs.sembrar("charges", `c${i}`, cobro(`c${i}`));
    const r = await obtenerResumenInicio(UID);
    expect(r.porCobrar?.parcial).toBe(true);
    expect(r.cuadrado?.parcial).toBe(false);
  });

  it("lee poco aunque la cuenta tenga mucha historia", async () => {
    // Cuenta grande: 2.000 cobros conciliados, 500 de fiado pagados, 1.000 registros, 300 alertas viejas.
    for (let i = 0; i < 2_000; i++) h.fs.sembrar("charges", `h${i}`, cobro(`h${i}`, { estado: "conciliado" }));
    for (let i = 0; i < 20; i++) h.fs.sembrar("charges", `a${i}`, cobro(`a${i}`, { estado: "enviado" }));
    h.fs.sembrar("ledgers", "l1", libreta("l1", 10_000));
    for (let i = 0; i < 5; i++) h.fs.sembrar("charges", `f${i}`, cobro(`f${i}`, { origen: { tipo: "fiado", id: "l1" }, estado: "pagado", monto: 1_000 }));
    for (let i = 0; i < 500; i++) h.fs.sembrar("charges", `fe${i}`, cobro(`fe${i}`, { origen: { tipo: "fiado", id: "l1" }, estado: "anulado" }));
    for (let i = 0; i < 1_000; i++) h.fs.sembrar("services", `s${i}`, { ownerUid: UID, estado: "confirmado" });
    for (let i = 0; i < 300; i++) h.fs.sembrar("alerts", `al${i}`, { ownerUid: UID, estado: "descartada", retencion: { activa: false } });
    for (let i = 0; i < 50; i++) {
      h.fs.sembrar("reconciliations", `r${i}`, conciliacion(`r${i}`, "confirmado", { actualizadoEn: T0 + i }));
      h.fs.sembrar("bankMovements", `m-r${i}`, movimiento(`m-r${i}`, "2026-11-01"));
    }
    h.fs.reiniciarLecturas();
    const r = await obtenerResumenInicio(UID);
    expect(r.porCobrar?.cantidad).toBe(20);
    expect(r.fiado?.monto).toBe(5_000);
    // cobros 20 + ventas 2 + conciliaciones (50 + 1 + 10 + 10) + fiado (1 + 5) + obligaciones 1
    // + alertas 2 + pagos 1 + honorarios 2 = 105. Con las consultas completas de cada sección, la misma cuenta
    // costaba 2.212 lecturas (medido con este fake al hacer T-59).
    expect(h.fs.lecturas).toBe(105);
  });
});
