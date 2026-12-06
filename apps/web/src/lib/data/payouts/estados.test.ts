/**
 * Servidor de estados de PayOut con Firestore en memoria y la auditoría REAL:
 * máquina de estados en transacción, efectos sobre el pago preparado y el
 * mandato, reconsulta (manda Payku) y cadena de auditoría íntegra.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { AlertSchema, type AuditEvent, type EstadoPayout } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";
import type { ConsultorPayout } from "./estados";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("./proveedor", () => ({
  obtenerProveedorPayout: () => {
    throw new Error("el test debe inyectar el proveedor");
  },
}));

const { aplicarEstadoPayout, reconsultarPayout, procesarNotificacionPayout, resolverPayoutFallidoManual, MOTIVO_FALLIDO_SIN_MANDATO } = await import("./estados");
const { idAlertaPagoDoble } = await import("@/lib/data/alertas/pago-doble");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const PYME = "u-pyme";
const PP = "pp-chg_1";

function payoutDoc(extra: Datos = {}): Datos {
  return {
    id: PP,
    ownerUid: PYME,
    creadoEn: T0 - 60_000,
    actualizadoEn: T0 - 60_000,
    preparedPaymentId: PP,
    chargeId: "chg_1",
    cobradorId: "u-cami",
    payoutAccountId: "pa-1",
    monto: 2000,
    estado: "pending",
    identificadorPayout: "po123",
    firmaHash: "a".repeat(64),
    ...extra,
  };
}

function ppDoc(extra: Datos = {}): Datos {
  return {
    id: PP,
    ownerUid: PYME,
    creadoEn: T0 - 120_000,
    actualizadoEn: T0 - 120_000,
    chargeId: "chg_1",
    cobradorId: "u-cami",
    monto: 2000,
    mandateId: "m-1",
    verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
    puntajeRiesgo: 0,
    motivosBloqueo: [],
    estado: "listo",
    ...extra,
  };
}

function mandatoDoc(extra: Datos = {}): Datos {
  return {
    id: "m-1",
    ownerUid: PYME,
    creadoEn: T0 - 1e6,
    actualizadoEn: T0 - 1e6,
    operaciones: ["aceptar_cobro"],
    contraparteIds: ["u-cami"],
    maxPorOperacion: 100_000,
    maxTotal: 500_000,
    usadoTotal: 12_000,
    vigenteHasta: "2027-12-31",
    proposito: "Honorarios",
    firma: "jws.de.prueba",
    estado: "vigente",
    textoLegible: "Mandato de prueba",
    ...extra,
  };
}

function cobroDoc(extra: Datos = {}): Datos {
  return {
    id: "chg_1",
    ownerUid: "u-cami",
    creadoEn: T0 - 1e6,
    actualizadoEn: T0 - 1e6,
    referencia: "KUA-ABCDEF",
    provider: "payku",
    providerId: "trx_1",
    url: "https://des.payku.cl/gateway/trx_1",
    monto: 2000,
    asunto: "Honorarios",
    estado: "enviado",
    origen: { tipo: "acuerdo", id: "agr-1" },
    ...extra,
  };
}

const auditoria = (uid = PYME) => (Object.values(h.fs.docs("audit")) as AuditEvent[]).filter((e) => e.ownerUid === uid).sort((a, b) => a.id.localeCompare(b.id));
const cadenaValida = (uid = PYME) => {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string };
  return verificarCadena(auditoria(uid), { cabezaEsperada: cabeza.hash }).ok;
};
const acciones = (uid = PYME) => auditoria(uid).map((e) => [e.accion, e.resultado, e.motivo]);

function consultor(estado: EstadoPayout, extra: { order?: string | null; monto?: number | null; falla?: Error; id?: string } = {}) {
  const consultarPayout = vi.fn(async (id: string) => {
    if (extra.falla) throw extra.falla;
    return {
      identificadorPayout: extra.id ?? id,
      estado,
      ...(extra.order === null ? {} : { order: extra.order ?? PP }),
      ...(extra.monto === null ? {} : { monto: extra.monto ?? 2000 }),
    };
  });
  return { nombre: "payku" as const, consultarPayout } satisfies ConsultorPayout;
}

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.setSystemTime(T0);
  h.fs = crearFirestoreMemoria({
    payouts: { [PP]: payoutDoc() },
    preparedPayments: { [PP]: ppDoc() },
    mandates: { "m-1": mandatoDoc() },
    charges: { chg_1: cobroDoc() },
  });
});

describe("aplicarEstadoPayout (público: solo transiciones del servidor)", () => {
  it.each(["success", "banking_error", "fraud_prevention"] as const)("%s sin reconsulta → requiere_reconsulta, sin cambios, auditado", async (estado) => {
    expect(await aplicarEstadoPayout(PP, estado, "payku_success", { origen: "reconsulta" })).toEqual({ resultado: "requiere_reconsulta", estado: "pending" });
    expect(h.fs.leer("payouts", PP)!.estado).toBe("pending");
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("listo");
    expect(h.fs.leer("charges", "chg_1")!.estado).toBe("enviado");
    expect(auditoria()[0]).toMatchObject({ accion: "payout.estado", resultado: "rechazado" });
    expect(auditoria()[0]!.motivo).toMatch(new RegExp(`^requiere_reconsulta;de=pending;a=${estado}`));
  });

  it("reservado → pending con identificador; reservado → fallido e incierto", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado", identificadorPayout: undefined }));
    expect((await aplicarEstadoPayout(PP, "pending", "payku_aceptado", { identificadorPayout: "po777", origen: "crear" })).resultado).toBe("aplicado");
    expect(h.fs.leer("payouts", PP)).toMatchObject({ estado: "pending", identificadorPayout: "po777" });
    expect(h.fs.leer("payouts", PP)!.provider).toBeUndefined();
    for (const destino of ["fallido", "incierto"] as const) {
      h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado" }));
      expect((await aplicarEstadoPayout(PP, destino)).resultado).toBe("aplicado");
      expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("listo");
    }
    expect(cadenaValida()).toBe(true);
  });

  it.each<[EstadoPayout, EstadoPayout]>([
    ["pending", "processing"],
    ["pending", "incierto"],
    ["incierto", "pending"],
    ["processing", "pending"],
    ["fallido", "pending"],
  ])("transición inválida %s → %s: rechazada, sin cambios, auditada", async (desde, hacia) => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: desde }));
    expect(await aplicarEstadoPayout(PP, hacia)).toEqual({ resultado: "transicion_invalida", desde, estado: desde });
    expect(h.fs.leer("payouts", PP)!.estado).toBe(desde);
    expect(auditoria()).toHaveLength(1);
    expect(auditoria()[0]).toMatchObject({ resultado: "rechazado", motivo: `transicion_invalida;de=${desde};a=${hacia}` });
  });

  it("mismo estado: sin cambios ni auditoría; inexistente o id inválido → no_encontrado", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado" }));
    expect(await aplicarEstadoPayout(PP, "reservado")).toEqual({ resultado: "sin_cambios", estado: "reservado" });
    expect(auditoria()).toHaveLength(0);
    expect(await aplicarEstadoPayout("nada", "pending")).toEqual({ resultado: "no_encontrado" });
    expect(await aplicarEstadoPayout("../x", "pending")).toEqual({ resultado: "no_encontrado" });
  });

  it("motivo con texto libre se sanea", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado" }));
    await aplicarEstadoPayout(PP, "fallido", "cuenta de Camila cerrada");
    expect(auditoria()[0]!.motivo).toContain("motivo=motivo_no_valido");
  });
});

describe("reconsulta success: pago preparado y cobro PayIn (pago doble)", () => {
  it("success: payout success, pago pagado_por_usuario, cobro pagado, reserva intacta, todo auditado", async () => {
    const r = await reconsultarPayout(PP, { proveedor: consultor("success") });
    expect(r).toEqual({ tipo: "procesado", resultado: { resultado: "aplicado", desde: "pending", estado: "success" } });
    expect(h.fs.leer("payouts", PP)).toMatchObject({ estado: "success", ultimaReconsultaEn: T0 });
    expect(h.fs.leer("preparedPayments", PP)).toMatchObject({ estado: "pagado_por_usuario" });
    expect(h.fs.leer("charges", "chg_1")).toMatchObject({ estado: "pagado", pagadoEn: T0, ultimoMotivo: "pagado_por_payout" });
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 12_000 });
    expect(acciones()).toEqual([
      ["payout.estado", "ok", "de=pending;a=success;pp=listo->pagado_por_usuario;reservaLiberada=0;cobro=pagado;origen=reconsulta;motivo=payku_success"],
    ]);
    expect(acciones("u-cami")).toEqual([["cobro.pagado_por_payout", "ok", `estadoCobro=enviado;payout=${PP};anulacion_link=propuesta`]]);
    expect(cadenaValida()).toBe(true);
    expect(cadenaValida("u-cami")).toBe(true);
    // Todo en la misma transacción.
    const lote = h.fs.commits.find((l) => l.some((w) => w.col === "charges"))!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["payouts", "preparedPayments", "charges", "audit", "auditHeads"]));
  });

  it.each(["pagado", "conciliado"])("cobro ya %s: no lo toca y alerta posible doble pago", async (estado) => {
    h.fs.sembrar("charges", "chg_1", cobroDoc({ estado }));
    await reconsultarPayout(PP, { proveedor: consultor("success") });
    expect(h.fs.leer("charges", "chg_1")!.estado).toBe(estado);
    expect(acciones()).toContainEqual(["payout.alerta", "error", "cobro_ya_pagado_posible_doble_pago"]);
    expect(cadenaValida()).toBe(true);
    // Alerta VISIBLE para la pyme, en la misma transacción, que solo PROPONE el reembolso.
    const alertas = Object.values(h.fs.docs("alerts"));
    expect(alertas).toEqual([
      expect.objectContaining({
        id: idAlertaPagoDoble(PYME, PP),
        ownerUid: PYME,
        tipo: "posible_pago_doble",
        severidad: "alta",
        estado: "abierta",
        resumen: expect.stringMatching(/^Posible pago doble de \$2\.000: .*kuadrAI no lo ejecuta\.$/),
        retencion: expect.objectContaining({ activa: false }),
      }),
    ]);
    expect(() => AlertSchema.parse(alertas[0])).not.toThrow();
    const lote = h.fs.commits.find((l) => l.some((w) => w.col === "alerts"))!;
    expect(lote.some((w) => w.col === "payouts")).toBe(true);
    expect(lote.find((w) => w.col === "alerts")!.op).toBe("create");
    expect(JSON.stringify(alertas)).not.toMatch(/u-cami|KUA-|po123/);
  });

  it("la alerta de pago doble no se duplica si ya existe", async () => {
    h.fs.sembrar("charges", "chg_1", cobroDoc({ estado: "pagado" }));
    h.fs.sembrar("alerts", idAlertaPagoDoble(PYME, PP), { id: idAlertaPagoDoble(PYME, PP), ownerUid: PYME, estado: "descartada" });
    await reconsultarPayout(PP, { proveedor: consultor("success") });
    expect(h.fs.leer("alerts", idAlertaPagoDoble(PYME, PP))).toEqual({ id: idAlertaPagoDoble(PYME, PP), ownerUid: PYME, estado: "descartada" });
  });

  it("success normal (pago listo y cobro por pagar): sin alerta", async () => {
    await reconsultarPayout(PP, { proveedor: consultor("success") });
    expect(h.fs.docs("alerts")).toEqual({});
  });

  it("cobro de otro dueño o inexistente: no lo toca y alerta", async () => {
    h.fs.sembrar("charges", "chg_1", cobroDoc({ ownerUid: "u-otro" }));
    await reconsultarPayout(PP, { proveedor: consultor("success") });
    expect(h.fs.leer("charges", "chg_1")!.estado).toBe("enviado");
    expect(acciones()).toContainEqual(["payout.alerta", "error", "cobro_ausente"]);
  });

  it.each(["bloqueado", "cancelado"])("success con pago %s: alerta success_con_pp_%s (error) y refleja que salió la plata", async (estado) => {
    h.fs.sembrar("preparedPayments", PP, ppDoc({ estado, motivosBloqueo: ["x"] }));
    await reconsultarPayout(PP, { proveedor: consultor("success") });
    expect(acciones()).toContainEqual(["payout.alerta", "error", `success_con_pp_${estado}`]);
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("pagado_por_usuario");
    expect(cadenaValida()).toBe(true);
    expect(Object.values(h.fs.docs("alerts"))).toEqual([expect.objectContaining({ ownerUid: PYME, tipo: "posible_pago_doble", estado: "abierta" })]);
  });

  it("success sin monto: aplica (TODO sandbox) y audita verificacion_monto_ausente", async () => {
    const r = await reconsultarPayout(PP, { proveedor: consultor("success", { monto: null }) });
    expect(r.tipo).toBe("procesado");
    expect(h.fs.leer("payouts", PP)!.estado).toBe("success");
    expect(acciones()[0]).toEqual(["payout.reconsultar", "error", "verificacion_monto_ausente;origen=reconsulta;motivo=payku_success"]);
    expect(cadenaValida()).toBe(true);
  });
});

describe("T-44e: payout fallido con el mandato ya no vigente", () => {
  it.each(["revocado", "suspendido", "expirado"] as const)("servidor, mandato %s: pago bloqueado y reserva liberada en la misma transacción", async (estadoMandato) => {
    h.fs.sembrar("mandates", "m-1", mandatoDoc({ estado: estadoMandato }));
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado", identificadorPayout: undefined }));
    expect(await aplicarEstadoPayout(PP, "fallido", "wallet_cuenta")).toEqual({ resultado: "aplicado", desde: "reservado", estado: "fallido" });
    const pp = h.fs.leer("preparedPayments", PP)!;
    expect(pp).toMatchObject({ estado: "bloqueado", motivosBloqueo: [MOTIVO_FALLIDO_SIN_MANDATO], verificaciones: { dentroDeMandato: false } });
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 10_000, estado: estadoMandato });
    // Payout, pago, mandato y auditoría en un solo commit.
    const lote = h.fs.commits.at(-1)!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["payouts", "preparedPayments", "mandates", "audit", "auditHeads"]));
    expect(auditoria().at(-1)).toMatchObject({
      accion: "payout.estado",
      resultado: "ok",
      motivo: `de=reservado;a=fallido;pp=listo->bloqueado;reservaLiberada=1;mandato=${estadoMandato};motivo=wallet_cuenta`,
      mandateId: "m-1",
    });
    expect(cadenaValida()).toBe(true);
  });

  it("servidor, mandato vigente: el pago sigue listo y la reserva intacta (como antes)", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado", identificadorPayout: undefined }));
    await aplicarEstadoPayout(PP, "fallido");
    expect(h.fs.leer("preparedPayments", PP)).toMatchObject({ estado: "listo", motivosBloqueo: [] });
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 12_000 });
    expect(auditoria().at(-1)!.motivo).toBe("de=reservado;a=fallido;pp=listo->listo;reservaLiberada=0;mandato=vigente");
  });

  it("mandato ajeno o inexistente: bloquea sin tocar la reserva de nadie", async () => {
    h.fs.sembrar("mandates", "m-1", mandatoDoc({ ownerUid: "u-otra", estado: "revocado" }));
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado" }));
    await aplicarEstadoPayout(PP, "fallido");
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("bloqueado");
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 12_000 });
    expect(auditoria().at(-1)!.motivo).toBe("de=reservado;a=fallido;pp=listo->bloqueado;reservaLiberada=0;mandato=ilegible");
  });

  it("pago que no estaba listo o sin mandato: no se toca", async () => {
    h.fs.sembrar("mandates", "m-1", mandatoDoc({ estado: "revocado" }));
    h.fs.sembrar("preparedPayments", PP, ppDoc({ estado: "cancelado", motivosBloqueo: ["anulado"] }));
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado" }));
    await aplicarEstadoPayout(PP, "fallido");
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("cancelado");
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 12_000 });
    expect(auditoria().at(-1)!.motivo).toBe("de=reservado;a=fallido");
  });

  it("resolución manual: incierto → fallido con el mandato revocado bloquea y libera; solo desde reservado o incierto", async () => {
    h.fs.sembrar("mandates", "m-1", mandatoDoc({ estado: "revocado" }));
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "incierto", identificadorPayout: undefined }));
    expect(await resolverPayoutFallidoManual(PP)).toEqual({ resultado: "aplicado", desde: "incierto", estado: "fallido" });
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("bloqueado");
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 10_000 });
    expect(auditoria().at(-1)).toMatchObject({
      actor: { tipo: "sistema", id: "payouts-manual" },
      motivo: "de=incierto;a=fallido;pp=listo->bloqueado;reservaLiberada=1;mandato=revocado;origen=manual;motivo=verificado_en_panel",
    });
    // Idempotente: otra vez no cambia nada.
    expect(await resolverPayoutFallidoManual(PP)).toEqual({ resultado: "sin_cambios", estado: "fallido" });
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 10_000 });
    for (const desde of ["pending", "processing", "success"] as const) {
      h.fs.sembrar("payouts", PP, payoutDoc({ estado: desde, identificadorPayout: undefined }));
      expect(await resolverPayoutFallidoManual(PP)).toEqual({ resultado: "transicion_invalida", desde, estado: desde });
    }
    expect(cadenaValida()).toBe(true);
  });

  it("resolución manual: un payout con identificador de Payku no se cierra a mano (requiere reconsulta)", async () => {
    h.fs.sembrar("mandates", "m-1", mandatoDoc({ estado: "vigente" }));
    for (const desde of ["reservado", "incierto"] as const) {
      h.fs.sembrar("payouts", PP, payoutDoc({ estado: desde, identificadorPayout: "po999" }));
      expect(await resolverPayoutFallidoManual(PP)).toEqual({ resultado: "requiere_reconsulta", estado: desde });
      expect(h.fs.leer("payouts", PP)!.estado).toBe(desde);
      expect(auditoria().at(-1)!.motivo).toMatch(/^requiere_reconsulta;con_identificador;de=/);
    }
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("listo");
    expect(cadenaValida()).toBe(true);
  });
});

describe("reconsulta con rechazo de Payku", () => {
  it.each(["banking_error", "fraud_prevention"] as const)("%s: pago bloqueado con motivo y reserva liberada", async (estado) => {
    await reconsultarPayout(PP, { proveedor: consultor(estado) });
    expect(h.fs.leer("payouts", PP)).toMatchObject({ estado, motivoRechazo: `payku_${estado}` });
    const pp = h.fs.leer("preparedPayments", PP)!;
    expect(pp.estado).toBe("bloqueado");
    expect((pp.motivosBloqueo as string[])[0]).toMatch(/No salió plata/);
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 10_000 });
    expect(h.fs.leer("charges", "chg_1")!.estado).toBe("enviado");
    expect(auditoria()[0]!.motivo).toContain("reservaLiberada=1");
    expect(cadenaValida()).toBe(true);
  });

  it("pago cancelado: un rechazo no lo convierte en bloqueado", async () => {
    h.fs.sembrar("preparedPayments", PP, ppDoc({ estado: "cancelado", motivosBloqueo: ["anulado"] }));
    await reconsultarPayout(PP, { proveedor: consultor("banking_error") });
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("cancelado");
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 12_000 });
  });

  it("pago ya bloqueado o mandato ajeno: no libera reserva", async () => {
    h.fs.sembrar("preparedPayments", PP, ppDoc({ estado: "bloqueado", motivosBloqueo: ["x"] }));
    await reconsultarPayout(PP, { proveedor: consultor("banking_error") });
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 12_000 });
    h.fs = crearFirestoreMemoria({ payouts: { [PP]: payoutDoc() }, preparedPayments: { [PP]: ppDoc() }, mandates: { "m-1": mandatoDoc({ ownerUid: "u-otra" }) } });
    await reconsultarPayout(PP, { proveedor: consultor("banking_error") });
    expect(h.fs.leer("mandates", "m-1")).toMatchObject({ usadoTotal: 12_000 });
    expect(auditoria()[0]!.motivo).toContain("reservaLiberada=0");
  });
});

describe("reconsultarPayout", () => {
  it("consulta con el identificador guardado", async () => {
    const p = consultor("processing");
    await reconsultarPayout(PP, { proveedor: p });
    expect(p.consultarPayout).toHaveBeenCalledWith("po123");
    expect(h.fs.leer("payouts", PP)!.estado).toBe("processing");
  });

  it.each<[EstadoPayout, EstadoPayout]>([
    ["processing", "pending"],
    ["success", "banking_error"],
  ])("reconsulta que retrocede %s → %s: rechazada", async (desde, hacia) => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: desde, ultimaReconsultaEn: undefined }));
    const r = await reconsultarPayout(PP, { proveedor: consultor(hacia) });
    if (desde === "success") expect(r).toEqual({ tipo: "terminal", estado: "success" });
    else expect(r).toEqual({ tipo: "procesado", resultado: { resultado: "transicion_invalida", desde, estado: desde } });
    expect(h.fs.leer("payouts", PP)!.estado).toBe(desde);
  });

  it("terminal: no consulta (idempotente)", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "success" }));
    const p = consultor("banking_error");
    expect(await reconsultarPayout(PP, { proveedor: p })).toEqual({ tipo: "terminal", estado: "success" });
    expect(p.consultarPayout).not.toHaveBeenCalled();
  });

  it("enfriamiento de 5 s entre reconsultas", async () => {
    const p = consultor("processing");
    await reconsultarPayout(PP, { proveedor: p });
    vi.setSystemTime(T0 + 1000);
    expect(await reconsultarPayout(PP, { proveedor: p })).toEqual({ tipo: "enfriamiento" });
    vi.setSystemTime(T0 + 6000);
    expect((await reconsultarPayout(PP, { proveedor: p })).tipo).toBe("procesado");
    expect(p.consultarPayout).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["monto distinto", { monto: 2500 }, "verificacion_monto"],
    ["order distinto", { order: "pp-otro" }, "verificacion_order"],
    ["identificador distinto", { id: "po999" }, "verificacion_identificador"],
  ])("%s: no aplica y audita el rechazo", async (_n, extra, motivo) => {
    const r = await reconsultarPayout(PP, { proveedor: consultor("success", extra) });
    expect(r).toEqual({ tipo: "verificacion_fallida", motivo });
    expect(h.fs.leer("payouts", PP)!.estado).toBe("pending");
    expect(h.fs.leer("charges", "chg_1")!.estado).toBe("enviado");
    expect(auditoria()[0]).toMatchObject({ accion: "payout.reconsultar", resultado: "rechazado" });
    expect(cadenaValida()).toBe(true);
  });

  it("consulta fallida (incierto): no cambia el estado, audita el código y no reintenta", async () => {
    const falla = Object.assign(new Error("Error de payout: incierto"), { codigo: "incierto" });
    const p = consultor("success", { falla });
    expect(await reconsultarPayout(PP, { proveedor: p })).toEqual({ tipo: "consulta_fallida" });
    expect(p.consultarPayout).toHaveBeenCalledTimes(1);
    expect(h.fs.leer("payouts", PP)!.estado).toBe("pending");
    expect(auditoria()[0]).toMatchObject({ resultado: "error", motivo: "consulta_fallida:incierto;origen=reconsulta" });
  });

  it("payout incierto sin identificador: usa el candidato solo si Payku confirma el order", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "incierto", identificadorPayout: undefined }));
    expect(await reconsultarPayout(PP, { proveedor: consultor("success") })).toEqual({ tipo: "sin_identificador" });
    expect(await reconsultarPayout(PP, { proveedor: consultor("success", { order: null }), identificadorCandidato: "po555" })).toEqual({
      tipo: "verificacion_fallida",
      motivo: "verificacion_order_ausente",
    });
    vi.setSystemTime(T0 + 6000);
    const r = await reconsultarPayout(PP, { proveedor: consultor("success"), identificadorCandidato: "po555" });
    expect(r.tipo).toBe("procesado");
    expect(h.fs.leer("payouts", PP)).toMatchObject({ estado: "success", identificadorPayout: "po555", provider: "payku" });
  });

  it("el proveedor se guarda junto con el identificador y solo con él", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado", identificadorPayout: undefined }));
    await aplicarEstadoPayout(PP, "pending", "payku_creado", { identificadorPayout: "po888", proveedor: "mock", origen: "crear" });
    expect(h.fs.leer("payouts", PP)).toMatchObject({ estado: "pending", identificadorPayout: "po888", provider: "mock" });
    // Un identificador nuevo no pisa el guardado, y el proveedor tampoco.
    await aplicarEstadoPayout(PP, "processing", "x", { identificadorPayout: "po999", proveedor: "payku" });
    expect(h.fs.leer("payouts", PP)).toMatchObject({ identificadorPayout: "po888", provider: "mock" });
  });

  it("identificador de otro proveedor (mock vs Payku): no se consulta y falla cerrado", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "pending", provider: "mock" }));
    const p = consultor("success");
    expect(await reconsultarPayout(PP, { proveedor: p })).toEqual({ tipo: "verificacion_fallida", motivo: "verificacion_proveedor" });
    expect(p.consultarPayout).not.toHaveBeenCalled();
    expect(h.fs.leer("payouts", PP)!.estado).toBe("pending");
    expect(acciones().at(-1)).toEqual(["payout.reconsultar", "rechazado", "verificacion_proveedor;origen=reconsulta"]);
    // Legado sin provider con id del mock: también se rechaza ante Payku.
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "pending", identificadorPayout: "mockpo_x", ultimaReconsultaEn: undefined }));
    expect(await reconsultarPayout(PP, { proveedor: consultor("success") })).toEqual({ tipo: "verificacion_fallida", motivo: "verificacion_proveedor" });
    // Mismo proveedor: consulta normal.
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "pending", provider: "payku", ultimaReconsultaEn: undefined }));
    expect((await reconsultarPayout(PP, { proveedor: consultor("processing") })).tipo).toBe("procesado");
  });

  it("reservado (caído entre el POST y pending): acepta la reconsulta con order verificado", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado", identificadorPayout: undefined }));
    const r = await reconsultarPayout(PP, { proveedor: consultor("success"), identificadorCandidato: "po555" });
    expect(r).toEqual({ tipo: "procesado", resultado: { resultado: "aplicado", desde: "reservado", estado: "success" } });
    expect(h.fs.leer("charges", "chg_1")!.estado).toBe("pagado");
  });

  it("reservado sin identificador de más de 2 minutos pasa a incierto; uno reciente no", async () => {
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado", identificadorPayout: undefined, actualizadoEn: T0 - 60_000 }));
    expect(await reconsultarPayout(PP, { proveedor: consultor("success") })).toEqual({ tipo: "sin_identificador" });
    expect(h.fs.leer("payouts", PP)!.estado).toBe("reservado");
    h.fs.sembrar("payouts", PP, payoutDoc({ estado: "reservado", identificadorPayout: undefined, actualizadoEn: T0 - 121_000 }));
    expect(await reconsultarPayout(PP, { proveedor: consultor("success") })).toEqual({ tipo: "vencido" });
    expect(h.fs.leer("payouts", PP)!.estado).toBe("incierto");
    expect(auditoria().at(-1)).toMatchObject({ accion: "payout.estado", resultado: "ok", motivo: "de=reservado;a=incierto;motivo=reservado_vencido;origen=reconsulta" });
    expect(cadenaValida()).toBe(true);
  });

  it("el candidato se ignora si el payout ya tiene identificador", async () => {
    const p = consultor("processing");
    await reconsultarPayout(PP, { proveedor: p, identificadorCandidato: "po-atacante" });
    expect(p.consultarPayout).toHaveBeenCalledWith("po123");
  });
});

describe("procesarNotificacionPayout", () => {
  it("audita payout.notificacion con el tipo de reconsulta, sin identificador ni cuerpo", async () => {
    await procesarNotificacionPayout(PP, "po123", { proveedor: consultor("success") });
    const ev = auditoria().at(-1)!;
    expect(ev).toMatchObject({ accion: "payout.notificacion", resultado: "ok", motivo: "reconsulta=procesado", actor: { tipo: "webhook", id: "payku-payout" } });
    expect(JSON.stringify(auditoria())).not.toContain("po123");
    await procesarNotificacionPayout(PP, "po123", { proveedor: consultor("success") });
    expect(auditoria().at(-1)).toMatchObject({ accion: "payout.notificacion", resultado: "ok", motivo: "reconsulta=terminal" });
    expect(cadenaValida()).toBe(true);
  });

  it("consulta fallida → resultado error; payout inexistente → sin auditoría", async () => {
    await procesarNotificacionPayout(PP, undefined, { proveedor: consultor("success", { falla: new Error("x") }) });
    expect(auditoria().at(-1)).toMatchObject({ accion: "payout.notificacion", resultado: "error", motivo: "reconsulta=consulta_fallida" });
    const n = Object.keys(h.fs.docs("audit")).length;
    expect(await procesarNotificacionPayout("pp-nada", undefined, { proveedor: consultor("success") })).toEqual({ tipo: "no_encontrado" });
    expect(Object.keys(h.fs.docs("audit"))).toHaveLength(n);
  });
});
