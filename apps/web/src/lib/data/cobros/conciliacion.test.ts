import { describe, expect, it, vi } from "vitest";
import type { EstadoCobroProveedor, PaymentProvider } from "@kuadrai/shared";
import { MockPaymentAdapter, crearAlmacenMock } from "@kuadrai/integrations/payku";
import {
  ESTADOS_EN_CURSO,
  decidirConciliacion,
  evaluarReserva,
  procesarNotificacionPayku,
  type CobroParaConciliar,
  type ContextoDecision,
  type Decision,
  type DepsConciliacion,
} from "./conciliacion";
import { BACKOFF_INTENTO_MS, ENFRIAMIENTO_ACTUALIZAR_MS, ENFRIAMIENTO_CONSULTA_MS } from "./politica";

const AHORA = 1_765_000_000_000;
const CTX: ContextoDecision = { ahora: AHORA, demo: false };

const COBRO: CobroParaConciliar = {
  id: "chg-1",
  ownerUid: "uid-1",
  referencia: "KUA-ABC234",
  monto: 18_000,
  provider: "payku",
  providerId: "trx0a1b2c3",
  estado: "enviado",
};

const PAGADO: EstadoCobroProveedor = {
  providerId: "trx0a1b2c3",
  estado: "success",
  referencia: "KUA-ABC234",
  monto: 18_000,
  moneda: "CLP",
};

type CobroGuardado = CobroParaConciliar & { pagadoEn?: number; verificadoEn?: number };

/** Firestore en memoria: reserva con enfriamiento y aplica cambios + auditoría, como las transacciones reales. */
function depsEnMemoria(
  consultar: (id: string) => Promise<EstadoCobroProveedor>,
  inicial: CobroParaConciliar = COBRO,
  opciones: { proveedor?: "payku" | "mock"; reloj?: { t: number } } = {},
) {
  const reloj = opciones.reloj ?? { t: AHORA };
  const cobros = new Map<string, CobroGuardado>([[inicial.id, { ...inicial }]]);
  const auditoria: NonNullable<Decision["auditoria"]>[] = [];
  const consultarSpy = vi.fn(consultar);
  const deps: DepsConciliacion = {
    proveedor: opciones.proveedor ?? "payku",
    async reservarConsulta(id, ahora, enfriamientoMs) {
      const cobro = cobros.get(id) ?? null;
      const resultado = evaluarReserva(cobro, ahora, opciones.proveedor ?? "payku", enfriamientoMs);
      if (resultado === "enfriamiento" && cobro && ESTADOS_EN_CURSO.has(cobro.estado)) cobro.reconsultaPendiente = true;
      if (resultado !== "ok" || !cobro) return { resultado };
      cobro.ultimoIntentoEn = ahora;
      return { resultado, cobro: { ...cobro } };
    },
    consultar: consultarSpy,
    async aplicar(id, decidir) {
      const actual = cobros.get(id);
      if (!actual) return { cambios: null, auditoria: null };
      const d = decidir({ ...actual });
      cobros.set(id, {
        ...actual,
        ...(d.cambios ?? {}),
        ...(d.ultimoMotivo !== undefined ? { ultimoMotivo: d.ultimoMotivo } : {}),
        ...(d.consultaExitosaEn !== undefined ? { ultimaConsultaEn: d.consultaExitosaEn, reconsultaPendiente: false } : {}),
      });
      if (d.auditoria) auditoria.push(d.auditoria);
      return d;
    },
    ahora: () => reloj.t,
  };
  return { deps, cobros, auditoria, consultarSpy, reloj };
}

describe("decidirConciliacion", () => {
  it("marca pagado solo si todo calza, con pagadoEn y verificadoEn", () => {
    const d = decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, pagadoEn: AHORA - 5 } }, CTX);
    expect(d.cambios).toEqual({ estado: "pagado", pagadoEn: AHORA - 5, verificadoEn: AHORA });
    expect(d.auditoria).toEqual({ accion: "cobro.conciliar", resultado: "ok", motivo: "pago_verificado" });
  });

  it("con el proveedor mock audita pago_simulado_demo", () => {
    const d = decidirConciliacion(COBRO, { ok: true, estado: PAGADO }, { ...CTX, demo: true });
    expect(d.auditoria?.motivo).toBe("pago_simulado_demo");
  });

  it.each([
    ["monto", { monto: 17_999 }],
    ["referencia", { referencia: "KUA-OTRA22" }],
    ["proveedor", { providerId: "trxOTRO" }],
  ] as const)("si no calza %s no marca pagado y audita rechazo con código", (motivo, cambio) => {
    const d = decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, ...cambio } }, CTX);
    expect(d.cambios).toBeNull();
    expect(d.auditoria).toEqual({ accion: "cobro.conciliar", resultado: "rechazado", motivo: `verificacion_${motivo}` });
  });

  it("moneda distinta no marca pagado", () => {
    const raro = { ...PAGADO, moneda: "USD" } as unknown as EstadoCobroProveedor;
    const d = decidirConciliacion(COBRO, { ok: true, estado: raro }, CTX);
    expect(d.cambios).toBeNull();
    expect(d.auditoria?.motivo).toBe("verificacion_moneda");
  });

  it("verification_key distinta entre notificación y proveedor no concilia", () => {
    const d = decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, verificationKey: "vk-real" } }, { ...CTX, verificationKeyNotificada: "vk-falsa" });
    expect(d.cambios).toBeNull();
    expect(d.auditoria).toEqual({ accion: "cobro.conciliar", resultado: "rechazado", motivo: "verificacion_verification_key" });
    // Si falta una de las dos, no bloquea.
    expect(decidirConciliacion(COBRO, { ok: true, estado: PAGADO }, { ...CTX, verificationKeyNotificada: "vk" }).cambios?.estado).toBe("pagado");
    const iguales = decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, verificationKey: "vk" } }, { ...CTX, verificationKeyNotificada: "vk" });
    expect(iguales.cambios?.estado).toBe("pagado");
  });

  it("pending/register no cambian nada; rejected y refunded se mapean", () => {
    expect(decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, estado: "pending" } }, CTX)).toEqual({ cambios: null, auditoria: null });
    expect(decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, estado: "register" } }, CTX)).toEqual({ cambios: null, auditoria: null });
    const r = decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, estado: "rejected" } }, CTX);
    expect(r.cambios).toEqual({ estado: "rechazado", verificadoEn: AHORA });
    expect(r.auditoria).toEqual({ accion: "cobro.estado", resultado: "ok", motivo: "proveedor_rejected" });
    const p = decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, estado: "refunded partial" } }, CTX);
    expect(p.cambios?.estado).toBe("reembolsado");
    expect(p.auditoria?.motivo).toBe("proveedor_refunded_partial");
  });

  it("un cobro pagado que Payku reembolsó pasa a reembolsado con evento cobro.estado", () => {
    const pagado = { ...COBRO, estado: "pagado" as const };
    const d = decidirConciliacion(pagado, { ok: true, estado: { ...PAGADO, estado: "refunded" } }, CTX);
    expect(d.cambios).toEqual({ estado: "reembolsado", verificadoEn: AHORA });
    expect(d.auditoria).toEqual({ accion: "cobro.estado", resultado: "ok", motivo: "proveedor_refunded" });
  });

  it("reembolso de un pagado con monto o referencia distintos no cambia el estado", () => {
    const pagado = { ...COBRO, estado: "pagado" as const };
    const d = decidirConciliacion(pagado, { ok: true, estado: { ...PAGADO, estado: "refunded", monto: 1 } }, CTX);
    expect(d.cambios).toBeNull();
    expect(d.auditoria?.motivo).toBe("verificacion_monto");
  });

  it("pagado + success es idempotente; pagado + rejected es inconsistencia sin cambio", () => {
    const pagado = { ...COBRO, estado: "pagado" as const };
    expect(decidirConciliacion(pagado, { ok: true, estado: PAGADO }, CTX)).toEqual({ cambios: null, auditoria: null });
    const r = decidirConciliacion(pagado, { ok: true, estado: { ...PAGADO, estado: "rejected" } }, CTX);
    expect(r.cambios).toBeNull();
    expect(r.auditoria?.resultado).toBe("rechazado");
  });

  it("conciliado es inmutable; un reembolso posterior solo deja la alerta reembolso_post_conciliacion", () => {
    const conciliado = { ...COBRO, estado: "conciliado" as const };
    const d = decidirConciliacion(conciliado, { ok: true, estado: { ...PAGADO, estado: "refunded" } }, CTX);
    expect(d.cambios).toBeNull();
    expect(d.auditoria).toEqual({ accion: "cobro.alerta", resultado: "ok", motivo: "reembolso_post_conciliacion" });
    expect(decidirConciliacion({ ...conciliado, ultimoMotivo: "reembolso_post_conciliacion" }, { ok: true, estado: { ...PAGADO, estado: "refunded" } }, CTX)).toEqual({ cambios: null, auditoria: null });
    expect(decidirConciliacion(conciliado, { ok: true, estado: PAGADO }, CTX)).toEqual({ cambios: null, auditoria: null });
    expect(decidirConciliacion(conciliado, { ok: true, estado: { ...PAGADO, estado: "refunded", monto: 1 } }, CTX)).toEqual({ cambios: null, auditoria: null });
    expect(decidirConciliacion(conciliado, { ok: false }, CTX)).toEqual({ cambios: null, auditoria: null });
  });

  it("si la reconsulta falla, no marca pagado y audita error", () => {
    const d = decidirConciliacion(COBRO, { ok: false }, CTX);
    expect(d.cambios).toBeNull();
    expect(d.auditoria).toEqual({ accion: "cobro.conciliar", resultado: "error", motivo: "consulta_proveedor_fallida" });
  });

  it("error o rechazo con el mismo motivo que el último registrado no se vuelve a auditar", () => {
    const yaAuditado = { ...COBRO, ultimoMotivo: "verificacion_monto" };
    expect(decidirConciliacion(yaAuditado, { ok: true, estado: { ...PAGADO, monto: 1 } }, CTX)).toEqual({ cambios: null, auditoria: null });
    expect(decidirConciliacion(yaAuditado, { ok: false }, CTX).auditoria?.motivo).toBe("consulta_proveedor_fallida");
  });

  it("la auditoría nunca lleva montos ni emails", () => {
    const d = decidirConciliacion(COBRO, { ok: true, estado: { ...PAGADO, monto: 1 } }, CTX);
    expect(d.auditoria?.motivo).not.toMatch(/\d{3,}|@/);
  });
});

describe("evaluarReserva", () => {
  it("sin cobro, de otro proveedor o dentro del enfriamiento no reconsulta", () => {
    expect(evaluarReserva(null, AHORA, "payku")).toBe("sin_cobro");
    expect(evaluarReserva({ ...COBRO, providerId: undefined }, AHORA, "payku")).toBe("sin_cobro");
    expect(evaluarReserva({ ...COBRO, provider: "mock" }, AHORA, "payku")).toBe("sin_cobro");
    expect(evaluarReserva(COBRO, AHORA, "mock")).toBe("sin_cobro");
    expect(evaluarReserva({ ...COBRO, ultimaConsultaEn: AHORA - ENFRIAMIENTO_CONSULTA_MS + 1 }, AHORA, "payku")).toBe("enfriamiento");
    expect(evaluarReserva({ ...COBRO, ultimaConsultaEn: AHORA - ENFRIAMIENTO_CONSULTA_MS }, AHORA, "payku")).toBe("ok");
    expect(evaluarReserva({ ...COBRO, ultimaConsultaEn: AHORA - ENFRIAMIENTO_ACTUALIZAR_MS }, AHORA, "payku", ENFRIAMIENTO_ACTUALIZAR_MS)).toBe("ok");
    expect(evaluarReserva({ ...COBRO, estado: "pagado" }, AHORA, "payku")).toBe("ok");
    expect(evaluarReserva({ ...COBRO, estado: "conciliado" }, AHORA, "payku")).toBe("ok");
    expect(evaluarReserva({ ...COBRO, ultimoIntentoEn: AHORA - BACKOFF_INTENTO_MS + 1 }, AHORA, "payku", 0)).toBe("enfriamiento");
    expect(evaluarReserva({ ...COBRO, ultimoIntentoEn: AHORA - BACKOFF_INTENTO_MS }, AHORA, "payku", 0)).toBe("ok");
  });
});

describe("procesarNotificacionPayku", () => {
  it("el resultado nunca depende del status del cuerpo: proveedor 'pending' no marca pagado", async () => {
    const { deps, cobros } = depsEnMemoria(async () => ({ ...PAGADO, estado: "pending" }));
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")?.estado).toBe("enviado");
  });

  it("proveedor 'success' verificado marca pagado", async () => {
    const { deps, cobros } = depsEnMemoria(async () => PAGADO);
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")).toMatchObject({ estado: "pagado", pagadoEn: AHORA, verificadoEn: AHORA });
  });

  it("siempre reconsulta con el providerId GUARDADO", async () => {
    const { deps, consultarSpy } = depsEnMemoria(async () => PAGADO);
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(consultarSpy).toHaveBeenCalledWith("trx0a1b2c3");
  });

  it("notificación repetida: enfriamiento de 30 s y luego idempotente (un solo cambio y una sola auditoría)", async () => {
    const { deps, cobros, auditoria, consultarSpy, reloj } = depsEnMemoria(async () => PAGADO);
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    const tras1 = { ...cobros.get("chg-1") };
    expect(await procesarNotificacionPayku({ cobroId: "chg-1" }, deps)).toEqual({ tipo: "enfriamiento" });
    expect(consultarSpy).toHaveBeenCalledTimes(1);
    reloj.t += ENFRIAMIENTO_CONSULTA_MS;
    const r3 = await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(r3).toEqual({ tipo: "procesado", decision: { cambios: null, auditoria: null, consultaExitosaEn: reloj.t } });
    expect(cobros.get("chg-1")).toEqual({ ...tras1, ultimaConsultaEn: reloj.t, ultimoIntentoEn: reloj.t, reconsultaPendiente: false });
    expect(auditoria).toHaveLength(1);
  });

  it("dos notificaciones concurrentes: la decisión se toma con el estado releído (un solo pago auditado)", async () => {
    const { deps, auditoria, cobros } = depsEnMemoria(async () => PAGADO);
    await Promise.all([procesarNotificacionPayku({ cobroId: "chg-1" }, deps), procesarNotificacionPayku({ cobroId: "chg-1" }, deps)]);
    expect(cobros.get("chg-1")?.estado).toBe("pagado");
    expect(auditoria).toHaveLength(1);
  });

  it("pending y luego success en menos de 30 s: la segunda queda pendiente y \"Actualizar estado\" la recupera", async () => {
    let estado: EstadoCobroProveedor = { ...PAGADO, estado: "pending" };
    const { deps, cobros, reloj } = depsEnMemoria(async () => estado);
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps); // pending
    estado = PAGADO;
    reloj.t += 5_000;
    expect(await procesarNotificacionPayku({ cobroId: "chg-1" }, deps)).toEqual({ tipo: "enfriamiento" });
    expect(cobros.get("chg-1")).toMatchObject({ estado: "enviado", reconsultaPendiente: true });
    reloj.t += ENFRIAMIENTO_ACTUALIZAR_MS;
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps, { enfriamientoMs: ENFRIAMIENTO_ACTUALIZAR_MS });
    expect(cobros.get("chg-1")).toMatchObject({ estado: "pagado", reconsultaPendiente: false });
  });

  it("si la reconsulta falla, no avanza ultimaConsultaEn (la siguiente notificación sí consulta)", async () => {
    let falla = true;
    const { deps, cobros, consultarSpy, reloj } = depsEnMemoria(async () => {
      if (falla) throw new Error("timeout");
      return PAGADO;
    });
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")?.ultimaConsultaEn).toBeUndefined();
    falla = false;
    reloj.t += 1_000;
    // Backoff de intento: dentro de 10 s no se vuelve a llamar al proveedor, aunque falló.
    expect(await procesarNotificacionPayku({ cobroId: "chg-1" }, deps)).toEqual({ tipo: "enfriamiento" });
    expect(cobros.get("chg-1")?.reconsultaPendiente).toBe(true);
    reloj.t += BACKOFF_INTENTO_MS;
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(consultarSpy).toHaveBeenCalledTimes(2);
    expect(cobros.get("chg-1")).toMatchObject({ estado: "pagado", ultimaConsultaEn: reloj.t });
  });

  it("un cobro pagado se reconsulta y pasa a reembolsado si Payku lo reembolsó", async () => {
    const { deps, cobros, auditoria } = depsEnMemoria(async () => ({ ...PAGADO, estado: "refunded" }), { ...COBRO, estado: "pagado" });
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")?.estado).toBe("reembolsado");
    expect(auditoria.at(-1)).toMatchObject({ accion: "cobro.estado", motivo: "proveedor_refunded" });
  });

  it("un cobro de otro proveedor que el activo no se reconsulta", async () => {
    const { deps, consultarSpy } = depsEnMemoria(async () => PAGADO, { ...COBRO, provider: "mock" });
    expect(await procesarNotificacionPayku({ cobroId: "chg-1" }, deps)).toEqual({ tipo: "sin_cobro" });
    expect(consultarSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["monto distinto", { monto: 1_800 }],
    ["referencia distinta", { referencia: "KUA-ZZZZ22" }],
    ["estado no success", { estado: "pending" as const }],
  ])("%s: no marca pagado", async (_n, cambio) => {
    const { deps, cobros } = depsEnMemoria(async () => ({ ...PAGADO, ...cambio }));
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")?.estado).not.toBe("pagado");
  });

  it("rechazos repetidos con el mismo motivo se auditan una sola vez", async () => {
    const { deps, auditoria, reloj } = depsEnMemoria(async () => ({ ...PAGADO, monto: 1 }));
    for (let i = 0; i < 3; i++) {
      await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
      reloj.t += ENFRIAMIENTO_CONSULTA_MS;
    }
    expect(auditoria).toEqual([{ accion: "cobro.conciliar", resultado: "rechazado", motivo: "verificacion_monto" }]);
  });

  it("si el proveedor falla, no marca pagado", async () => {
    const { deps, cobros } = depsEnMemoria(async () => {
      throw new Error("timeout");
    });
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")?.estado).toBe("enviado");
  });

  it("cobro inexistente: no consulta nada", async () => {
    const { deps, consultarSpy } = depsEnMemoria(async () => PAGADO);
    expect(await procesarNotificacionPayku({ cobroId: "chg-NOEXISTE" }, deps)).toEqual({ tipo: "sin_cobro" });
    expect(consultarSpy).not.toHaveBeenCalled();
  });

  it("flujo completo con el MockPaymentAdapter: crear, simular pago y conciliar como demo", async () => {
    const mock = new MockPaymentAdapter(crearAlmacenMock());
    const proveedor: PaymentProvider = mock;
    const { providerId } = await proveedor.crearCobro({
      referencia: "KUA-ABC234",
      monto: 18_000,
      asunto: "Taller",
      emailPagador: "pagador@correo.kuadrai.test",
      urlRetorno: "http://localhost:3000/cobros",
    });
    const { deps, cobros, auditoria, reloj } = depsEnMemoria((id) => mock.consultarCobro(id), { ...COBRO, provider: "mock", providerId }, { proveedor: "mock" });
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")?.estado).toBe("enviado"); // aún "register"
    mock.simularPago(providerId, "success");
    reloj.t += ENFRIAMIENTO_CONSULTA_MS;
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(cobros.get("chg-1")?.estado).toBe("pagado");
    expect(auditoria.at(-1)?.motivo).toBe("pago_simulado_demo");
  });
});

describe("pago doble: cobro pagado por PayOut que Payku confirma también por PayIn (T-44c)", () => {
  const PAGADO_POR_PAYOUT: CobroParaConciliar = { ...COBRO, estado: "pagado", ultimoMotivo: "pagado_por_payout" };

  it("decide la alerta (sin cambiar el estado) y solo PROPONE el reembolso", () => {
    expect(decidirConciliacion(PAGADO_POR_PAYOUT, { ok: true, estado: PAGADO }, CTX)).toEqual({
      cambios: null,
      auditoria: { accion: "cobro.alerta", resultado: "error", motivo: "posible_pago_doble;reembolso=propuesto" },
      ultimoMotivo: "posible_pago_doble",
      alertaPagoDoble: true,
    });
    // PayIn aún pendiente: no hay pago doble.
    expect(decidirConciliacion(PAGADO_POR_PAYOUT, { ok: true, estado: { ...PAGADO, estado: "pending" } }, CTX)).toEqual({ cambios: null, auditoria: null });
    // Un cobro pagado por el link (no por payout) sigue idempotente.
    expect(decidirConciliacion({ ...COBRO, estado: "pagado" }, { ok: true, estado: PAGADO }, CTX)).toEqual({ cambios: null, auditoria: null });
  });

  it("procesarNotificacionPayku pide la alerta visible una sola vez y no toca el estado", async () => {
    const { deps, cobros, auditoria, reloj } = depsEnMemoria(async () => PAGADO, PAGADO_POR_PAYOUT);
    const alertarPagoDoble = vi.fn(async () => undefined);
    deps.alertarPagoDoble = alertarPagoDoble;
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(alertarPagoDoble).toHaveBeenCalledTimes(1);
    expect(alertarPagoDoble).toHaveBeenCalledWith(expect.objectContaining({ id: "chg-1", ownerUid: "uid-1", monto: 18_000 }));
    expect(cobros.get("chg-1")).toMatchObject({ estado: "pagado", ultimoMotivo: "posible_pago_doble" });
    expect(auditoria).toEqual([{ accion: "cobro.alerta", resultado: "error", motivo: "posible_pago_doble;reembolso=propuesto" }]);

    reloj.t += ENFRIAMIENTO_CONSULTA_MS + 1;
    await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(alertarPagoDoble).toHaveBeenCalledTimes(1);
    expect(auditoria).toHaveLength(1);
  });

  it("si crear la alerta falla, la conciliación igual termina (la auditoría ya quedó) y el log no lleva datos", async () => {
    const { deps, auditoria } = depsEnMemoria(async () => PAGADO, PAGADO_POR_PAYOUT);
    deps.alertarPagoDoble = vi.fn(async () => {
      throw new Error("uid-1 KUA-ABC234");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await procesarNotificacionPayku({ cobroId: "chg-1" }, deps);
    expect(r.tipo).toBe("procesado");
    expect(auditoria).toHaveLength(1);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/uid-1|KUA-/);
    log.mockRestore();
  });

  it("sin la dependencia, queda solo la auditoría", async () => {
    const { deps, auditoria } = depsEnMemoria(async () => PAGADO, PAGADO_POR_PAYOUT);
    await expect(procesarNotificacionPayku({ cobroId: "chg-1" }, deps)).resolves.toMatchObject({ tipo: "procesado" });
    expect(auditoria.map((a) => a.motivo)).toEqual(["posible_pago_doble;reembolso=propuesto"]);
  });
});
