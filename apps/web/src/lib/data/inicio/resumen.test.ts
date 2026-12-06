import { describe, expect, it } from "vitest";
import { calcularResumenInicio, type EntradaInicio } from "./resumen";

const HOY = "2026-12-06";

/** Cuenta parecida a la de Camila en el seed. */
function base(): EntradaInicio {
  return {
    hoy: HOY,
    cobros: [
      { id: "c1", asunto: "Taza esmaltada del martes", monto: 18_000, estado: "pendiente" },
      { id: "c2", asunto: "Taller de torno del sábado", monto: 18_000, estado: "enviado" },
      { id: "c3", asunto: "Taller grupal", monto: 32_000, estado: "borrador" },
    ],
    ventas: { total: 3, porPagar: 2 },
    conciliaciones: {
      confirmadas: [
        { conciliacion: { confianza: 98, objetivos: [{ tipo: "charge", id: "c4", montoAplicado: 25_000 }], movementIds: ["m1"], actualizadoEn: 1 }, movimientos: [{ fecha: "2026-11-16" }] },
        { conciliacion: { confianza: 99, objetivos: [{ tipo: "charge", id: "c5", montoAplicado: 5_000 }], movementIds: ["m2"], actualizadoEn: 2 }, movimientos: [{ fecha: "2026-11-27" }] },
      ],
      porRevisar: 0,
      asuntos: [
        { id: "c4", asunto: "Set de platos de gres" },
        { id: "c5", asunto: "Abono fiado" },
      ],
    },
    libretas: [
      { clienteNombre: "Josefa R.", tope: 30_000, saldo: { saldo: 7_000 } },
      { clienteNombre: "Pedro", saldo: { saldo: 0 } },
    ],
    obligaciones: [
      { tipo: "F29", descripcion: "F29 (IVA mensual)", vencimiento: "2026-12-20", monto: 9_101, estado: "pendiente" },
      { tipo: "F29", descripcion: "F29 de octubre", vencimiento: "2026-11-20", monto: 5_000, estado: "pagada" },
    ],
    tieneCuentaCobro: false,
    alertas: { abiertas: 0, retenciones: 0 },
    pagos: { preparados: 0 },
    honorarios: { porEnviar: 0, porConfirmar: 0 },
    permisosFinanzas: [],
  };
}

describe("calcularResumenInicio", () => {
  it("calcula las cuatro cifras de la cuenta demo", () => {
    const r = calcularResumenInicio(base());
    expect(r.porCobrar).toEqual({ monto: 36_000, cantidad: 2, borradores: { monto: 32_000, cantidad: 1 }, parcial: false });
    expect(r.cuadrado).toEqual({ monto: 30_000, movimientos: 2, porRevisar: 0, parcial: false });
    expect(r.fiado).toEqual({ monto: 7_000, clientes: 1, principal: { nombre: "Josefa R.", saldo: 7_000, tope: 30_000 } });
    expect(r.fisco).toEqual({ descripcion: "F29 (IVA mensual)", monto: 9_101, vencimiento: "2026-12-20", dias: 14 });
  });

  it("arma la frase del saludo y ordena las tareas por urgencia", () => {
    const r = calcularResumenInicio(base());
    expect(r.frase).toBe("Tienes $36.000 por cobrar, un F29 en 14 días y una cuenta por registrar.");
    expect(r.tareas.map((t) => t.id)).toEqual(["cuenta-cobro", "cobros", "fisco", "borradores", "fiado"]);
    expect(r.tareas[1]?.titulo).toBe("2 cobros pendientes por $36.000");
    expect(r.tareas[1]?.detalle).toContain("Taza esmaltada del martes y Taller de torno del sábado");
    expect(r.tareas[3]?.titulo).toBe("Taller grupal: $32.000 sin link de cobro");
  });

  it("muestra lo último cuadrado del más reciente al más antiguo", () => {
    const r = calcularResumenInicio(base());
    expect(r.ultimos).toEqual([
      { monto: 5_000, fecha: "2026-11-27", detalle: "Abono fiado", confianza: 99 },
      { monto: 25_000, fecha: "2026-11-16", detalle: "Set de platos de gres", confianza: 98 },
    ]);
    expect(r.sinAlertasNiPagos).toBe(true);
  });

  it("resume el estado de cada acceso directo", () => {
    const a = calcularResumenInicio(base()).accesos;
    expect(a.cobros.texto).toBe("2 pendientes · 1 borrador");
    expect(a.ventas.texto).toBe("3 ventas · 2 por pagar");
    expect(a.fiado.texto).toBe("1 cliente · $7.000 por cobrar");
    expect(a.cuentaCobro).toEqual({ texto: "Sin cuenta registrada", ojo: true });
    expect(a.documentos.texto).toBe("Vence el 20-12");
    expect(a.copiloto.texto).toBe("Retención 2026: 15,25 %");
    expect(a.conciliacion.texto).toBe("2 cuadrados · 0 por revisar");
    expect(a.alertas.texto).toBe("Sin alertas");
    expect(a.pagos.texto).toBe("Nada por pagar");
    expect(a.honorarios.texto).toBe("Nada por confirmar");
  });

  it("cuenta las propuestas por revisar", () => {
    const e = base();
    e.conciliaciones = { ...e.conciliaciones!, porRevisar: 3 };
    const r = calcularResumenInicio(e);
    expect(r.cuadrado?.porRevisar).toBe(3);
    expect(r.tareas.find((t) => t.id === "conciliacion")?.titulo).toBe("3 coincidencias de tu cartola por confirmar");
    expect(r.accesos.conciliacion).toEqual({ texto: "2 cuadrados · 3 por revisar", ojo: true });
  });

  it("pone primero las alertas abiertas y una obligación vencida; con alerta abierta no ofrece pagos", () => {
    const e = base();
    e.alertas = { abiertas: 1, retenciones: 1 };
    e.obligaciones = [{ tipo: "F29", descripcion: "F29 de noviembre", vencimiento: "2026-12-01", monto: 4_000, estado: "pendiente" }];
    e.pagos = { preparados: 2 };
    const r = calcularResumenInicio(e);
    expect(r.tareas.slice(0, 4).map((t) => t.id)).toEqual(["alertas", "fisco-vencido", "cuenta-cobro", "cobros"]);
    expect(r.tareas.some((t) => t.id === "pagos" || t.id === "fisco")).toBe(false);
    expect(r.accesos.pagos.texto).toBe("Nada por pagar");
    expect(r.frase).toBe("Tienes $36.000 por cobrar, un F29 vencido y una cuenta por registrar.");
    expect(r.accesos.documentos).toEqual({ texto: "Vencido el 01-12", ojo: true });
    expect(r.sinAlertasNiPagos).toBe(false);
  });

  it("no avisa al fisco si falta más de 30 días", () => {
    const e = base();
    e.obligaciones = [{ tipo: "renta_F22", descripcion: "Operación Renta", vencimiento: "2027-04-30", monto: 1_000, estado: "pendiente" }];
    const r = calcularResumenInicio(e);
    expect(r.tareas.some((t) => t.id === "fisco")).toBe(false);
    expect(r.fisco).not.toBe("sin_dato");
  });

  it("una fuente que falló no se convierte en cero ni en 'sin cuenta'", () => {
    const e = base();
    e.cobros = null;
    e.tieneCuentaCobro = null;
    e.obligaciones = null;
    e.alertas = null;
    e.ventas = null;
    e.honorarios = null;
    e.pagos = null;
    const r = calcularResumenInicio(e);
    expect(r.porCobrar).toBeNull();
    expect(r.fisco).toBe("sin_dato");
    expect(r.tareas.some((t) => ["cuenta-cobro", "cobros", "borradores", "pagos", "honorarios"].includes(t.id))).toBe(false);
    expect(r.accesos.cuentaCobro.texto).toBe("Sin dato por ahora");
    expect(r.accesos.ventas.texto).toBe("Sin dato por ahora");
    expect(r.accesos.honorarios.texto).toBe("Sin dato por ahora");
    expect(r.accesos.pagos.texto).toBe("Sin dato por ahora");
    expect(r.sinAlertasNiPagos).toBeNull();
    // Lo último cuadrado sigue: el asunto viene con la conciliación.
    expect(r.ultimos[0]?.detalle).toBe("Abono fiado");
  });

  it("sin el asunto del cobro, lo último cuadrado dice 'Cobro'", () => {
    const e = base();
    e.conciliaciones = { ...e.conciliaciones!, asuntos: [] };
    expect(calcularResumenInicio(e).ultimos[0]?.detalle).toBe("Cobro");
  });

  it("sin nada pendiente, lo dice", () => {
    const e = base();
    e.cobros = [];
    e.libretas = [];
    e.obligaciones = [];
    e.tieneCuentaCobro = true;
    const r = calcularResumenInicio(e);
    expect(r.tareas).toEqual([]);
    expect(r.frase).toBe("Todo cuadrado por ahora. Nada urgente que hacer hoy.");
    expect(r.fisco).toBeNull();
  });

  it("auditoría T-54: una alerta ya respondida no se pide revisar; la pausa se afirma solo con retención activa", () => {
    const e = base();
    // Solo `no_reconocida` (ya respondida, sin retención): no hay nada abierto.
    e.alertas = { abiertas: 0, retenciones: 0 };
    let r = calcularResumenInicio(e);
    expect(r.tareas.some((t) => t.id === "alertas" || t.id === "retencion")).toBe(false);
    expect(r.accesos.alertas).toEqual({ texto: "Sin alertas", ojo: false });

    e.alertas = { abiertas: 0, retenciones: 1 };
    r = calcularResumenInicio(e);
    expect(r.tareas[0]?.id).toBe("retencion");
    expect(r.accesos.alertas).toEqual({ texto: "Retención activa", ojo: true });
    expect(r.sinAlertasNiPagos).toBe(false);

    // Posible pago doble: abierta, sin retención. No se dice que los pagos están en pausa.
    e.alertas = { abiertas: 1, retenciones: 0 };
    r = calcularResumenInicio(e);
    expect(r.tareas[0]?.id).toBe("alertas");
    expect(r.tareas[0]?.detalle).not.toMatch(/pausa|retenid/);

    e.alertas = { abiertas: 1, retenciones: 1 };
    expect(calcularResumenInicio(e).tareas[0]?.detalle).toMatch(/pausa/);
  });

  it("T-59: los pagos guardados como listos se muestran como preparados, sin afirmar que se pueden pagar", () => {
    const e = base();
    e.pagos = { preparados: 1 };
    let r = calcularResumenInicio(e);
    const tarea = r.tareas.find((t) => t.id === "pagos");
    expect(tarea?.titulo).toBe("1 pago preparado");
    expect(tarea?.detalle).toBe("Revísalos en Pagos antes de pagar: ahí se vuelve a verificar todo.");
    expect(tarea?.titulo).not.toMatch(/listo|aprobar/);
    expect(r.accesos.pagos.texto).toBe("1 preparado por revisar");
    expect(r.sinAlertasNiPagos).toBe(false);

    e.pagos = { preparados: 3 };
    r = calcularResumenInicio(e);
    expect(r.tareas.find((t) => t.id === "pagos")?.titulo).toBe("3 pagos preparados");
    expect(r.accesos.pagos.texto).toBe("3 preparados por revisar");

    // Con retención activa /pagos no deja pagar: se cuentan 0.
    e.alertas = { abiertas: 0, retenciones: 1 };
    r = calcularResumenInicio(e);
    expect(r.tareas.some((t) => t.id === "pagos")).toBe(false);
    expect(r.accesos.pagos.texto).toBe("Nada por pagar");
  });

  it("T-59: honorarios por enviar y por confirmar salen de contadores", () => {
    const e = base();
    e.honorarios = { porEnviar: 2, porConfirmar: 1 };
    const r = calcularResumenInicio(e);
    expect(r.tareas.find((t) => t.id === "honorarios")?.titulo).toBe("2 registros de servicio sin enviar a tu cliente");
    expect(r.accesos.honorarios.texto).toBe("1 registro espera confirmación");
  });

  it("T-59: ventas sin ninguna", () => {
    const e = base();
    e.ventas = { total: 0, porPagar: 0 };
    expect(calcularResumenInicio(e).accesos.ventas.texto).toBe("Sin ventas todavía");
  });

  it("T-59: si la lectura de cobros llegó al tope, las cifras se marcan parciales y los textos dicen 'al menos'", () => {
    const e = base();
    e.cobrosParcial = true;
    const r = calcularResumenInicio(e);
    expect(r.porCobrar?.parcial).toBe(true);
    expect(r.frase).toBe("Tienes al menos $36.000 por cobrar, un F29 en 14 días y una cuenta por registrar.");
    expect(r.tareas.find((t) => t.id === "cobros")?.titulo).toBe("Al menos 2 cobros pendientes por $36.000 o más");
    expect(r.tareas.find((t) => t.id === "borradores")?.titulo).toBe("Al menos 1 borrador por $32.000 o más sin link de cobro");
    expect(r.accesos.cobros.texto).toBe("2+ pendientes · 1+ borradores");
  });

  it("T-59: si la lectura de confirmadas llegó al tope, 'cuadrado' se marca parcial", () => {
    const e = base();
    e.conciliaciones = { ...e.conciliaciones!, parcial: true };
    const r = calcularResumenInicio(e);
    expect(r.cuadrado?.parcial).toBe(true);
    expect(r.accesos.conciliacion.texto).toBe("2+ cuadrados · 0 por revisar");
  });

  it("auditoría T-54: si el saldo del fiado no es confiable, se muestra sin dato", () => {
    const e = base();
    e.libretas = [{ clienteNombre: "Josefa R.", saldo: { saldo: 7_000 }, saldoConfiable: false }];
    const r = calcularResumenInicio(e);
    expect(r.fiado).toBeNull();
    expect(r.accesos.fiado.texto).toBe("Sin dato por ahora");
    expect(r.tareas.some((t) => t.id === "fiado")).toBe(false);
  });
});
