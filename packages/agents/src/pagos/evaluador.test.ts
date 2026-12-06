import { describe, expect, it } from "vitest";
import { verificarMandato } from "../mandatos/verificar";
import { evaluarPagoPreparado, UMBRALES_PAGO, urlDePagoPermitida, type EntradaEvaluacion } from "./evaluador";

const mandatoBase = {
  estado: "vigente" as const,
  vigenteHasta: "2026-12-31",
  operaciones: ["aceptar_cobro" as const],
  contraparteIds: ["seed-diego"],
  maxPorOperacion: 450_000,
  maxTotal: 1_500_000,
  usadoTotal: 0,
};
const op = { tipo: "aceptar_cobro" as const, contraparteId: "seed-diego", monto: 216_112, fecha: "2026-12-05" };

/** Pago que pasa todo: 3 días confirmados, BHE que calza, sin riesgo, dentro del mandato, bajo $300.000. */
function base(): EntradaEvaluacion {
  return {
    cobro: { estado: "enviado", monto: 216_112, url: "https://des.payku.cl/c/abc" },
    acumuladoDiarioDestinatario: 0,
    acuerdo: { estado: "activo" },
    servicios: [
      { fecha: "2026-11-24", estado: "confirmado", confirmadoPorCliente: true },
      { fecha: "2026-11-25", estado: "confirmado", confirmadoPorCliente: true },
      { fecha: "2026-11-26", estado: "confirmado", confirmadoPorCliente: true },
      // Fuera del período de la boleta: no cuenta.
      { fecha: "2026-12-01", estado: "enviado", confirmadoPorCliente: false },
    ],
    boleta: { bruto: 255_000, liquido: 216_112, periodo: { desde: "2026-11-24", hasta: "2026-11-26" }, cruce: { estado: "calza", diferencias: [] }, conRetencion: true },
    riesgo: { retencionActiva: false, alertasAbiertas: 0 },
    mandato: { firmaValida: true, verificacion: verificarMandato(mandatoBase, op) },
    segundaAprobacion: { otorgada: false },
  };
}

describe("evaluarPagoPreparado", () => {
  it("listo cuando todo calza, sin motivos y con puntaje 0", () => {
    const r = evaluarPagoPreparado(base());
    expect(r).toMatchObject({
      estado: "listo",
      puntajeRiesgo: 0,
      motivosBloqueo: [],
      verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
    });
  });

  describe("cada verificación bloquea por separado", () => {
    it("servicios: sin días confirmados en el período", () => {
      const e = base();
      e.servicios = e.servicios.map((s) => ({ ...s, estado: "enviado", confirmadoPorCliente: false }));
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.verificaciones).toMatchObject({ serviciosConfirmados: false, documentoCalza: true, riesgoOk: true, dentroDeMandato: true });
      expect(r.motivosBloqueo).toEqual(["Aún no confirmas los días o entregables de este cobro."]);
    });

    it("servicios: marcado confirmado pero sin confirmación del cliente no cuenta", () => {
      const e = base();
      e.servicios[0] = { ...e.servicios[0]!, confirmadoPorCliente: false };
      const r = evaluarPagoPreparado(e);
      expect(r.verificaciones.serviciosConfirmados).toBe(false);
      expect(r.motivosBloqueo).toEqual(["Hay 1 día del período sin tu confirmación."]);
    });

    it("servicios: un día objetado en el período", () => {
      const e = base();
      e.servicios[1] = { ...e.servicios[1]!, estado: "objetado", confirmadoPorCliente: false };
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.verificaciones.serviciosConfirmados).toBe(false);
      expect(r.motivosBloqueo).toEqual(["Objetaste 1 día del período de la boleta."]);
    });

    it("boleta: el cruce no calza", () => {
      const e = base();
      e.boleta = { ...e.boleta!, cruce: { estado: "no_calza", diferencias: ["Un día de más"] } };
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.verificaciones).toMatchObject({ serviciosConfirmados: true, documentoCalza: false, riesgoOk: true, dentroDeMandato: true });
      expect(r.motivosBloqueo).toEqual(["La boleta no calza con los días confirmados."]);
    });

    it("boleta: el monto del cobro no es el líquido de la boleta", () => {
      const e = base();
      e.cobro = { ...e.cobro, monto: 255_000 };
      e.mandato = { firmaValida: true, verificacion: verificarMandato(mandatoBase, { ...op, monto: 255_000 }) };
      const r = evaluarPagoPreparado(e);
      expect(r.verificaciones.documentoCalza).toBe(false);
      expect(r.motivosBloqueo).toEqual(["El cobro ($255.000) no calza con la boleta ($216.112 líquido)."]);
    });

    it("boleta: sin retención (conRetencion=false) el cobro debe ser el bruto, diga lo que diga el acuerdo", () => {
      const e = base();
      e.boleta = { ...e.boleta!, conRetencion: false };
      const r = evaluarPagoPreparado(e);
      expect(r.verificaciones.documentoCalza).toBe(false);
      expect(r.motivosBloqueo).toEqual(["El cobro ($216.112) no calza con la boleta ($255.000 bruto)."]);
      e.cobro = { ...e.cobro, monto: 255_000 };
      e.mandato = { firmaValida: true, verificacion: verificarMandato(mandatoBase, { ...op, monto: 255_000 }) };
      expect(evaluarPagoPreparado(e).estado).toBe("listo");
    });

    it("boleta: ya respalda otro cobro", () => {
      const e = base();
      e.boleta = null;
      e.boletaOcupada = true;
      const r = evaluarPagoPreparado(e);
      expect(r.verificaciones.documentoCalza).toBe(false);
      expect(r.motivosBloqueo).toContain("Esta boleta ya respalda otro cobro.");
      expect(r.motivosBloqueo).not.toContain("No hay una boleta de honorarios que calce con el monto del cobro.");
    });

    it("boleta: sin boleta bloquea servicios (sin período) y documento", () => {
      const e = base();
      e.boleta = null;
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.verificaciones).toMatchObject({ serviciosConfirmados: false, documentoCalza: false, riesgoOk: true, dentroDeMandato: true });
      expect(r.motivosBloqueo).toContain("No hay una boleta de honorarios que calce con el monto del cobro.");
    });

    it("riesgo: retención activa", () => {
      const e = base();
      e.riesgo = { retencionActiva: true, alertasAbiertas: 1 };
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.puntajeRiesgo).toBe(100);
      expect(r.verificaciones).toMatchObject({ serviciosConfirmados: true, documentoCalza: true, riesgoOk: false, dentroDeMandato: true });
      expect(r.motivosBloqueo).toEqual(["Tienes una retención activa: responde la alerta en Alertas antes de pagar."]);
    });

    it("riesgo: alerta abierta sin retención", () => {
      const e = base();
      e.riesgo = { retencionActiva: false, alertasAbiertas: 1 };
      const r = evaluarPagoPreparado(e);
      expect(r.verificaciones.riesgoOk).toBe(false);
      expect(r.puntajeRiesgo).toBe(60);
      expect(r.motivosBloqueo).toEqual(["Tienes una alerta de riesgo sin responder."]);
    });

    it("riesgo: señales que suman 60 o más bloquean; bajo 60 no", () => {
      const e = base();
      e.riesgo = { retencionActiva: false, alertasAbiertas: 0, senales: [{ codigo: "posible_duplicado", puntos: 25, descripcion: "Posible cobro duplicado." }] };
      expect(evaluarPagoPreparado(e)).toMatchObject({ estado: "listo", puntajeRiesgo: 25 });
      e.riesgo.senales!.push({ codigo: "cambio_destino", puntos: 40, descripcion: "Cambio de destino sin reconfirmar." });
      const r = evaluarPagoPreparado(e);
      expect(r).toMatchObject({ estado: "bloqueado", puntajeRiesgo: 65 });
      expect(r.verificaciones.riesgoOk).toBe(false);
      expect(r.motivosBloqueo[0]).toMatch(/^Puntaje de riesgo alto \(65\/100\)/);
    });

    it("mandato: no hay", () => {
      const e = base();
      e.mandato = null;
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.verificaciones).toMatchObject({ serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: false });
      expect(r.motivosBloqueo).toEqual(["No tienes un mandato que cubra pagos a esta persona. Créalo en Mandatos."]);
    });

    it("mandato: firma inválida", () => {
      const e = base();
      e.mandato = { ...e.mandato!, firmaValida: false };
      const r = evaluarPagoPreparado(e);
      expect(r.verificaciones.dentroDeMandato).toBe(false);
      expect(r.motivosBloqueo).toEqual(["La firma del mandato no es válida: revócalo y firma uno nuevo."]);
    });

    it("mandato: fuera de rango (máximo por pago y total)", () => {
      const e = base();
      e.mandato = { firmaValida: true, verificacion: verificarMandato({ ...mandatoBase, maxPorOperacion: 200_000, maxTotal: 1_000_000, usadoTotal: 900_000 }, op) };
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.verificaciones.dentroDeMandato).toBe(false);
      expect(r.motivosBloqueo).toEqual([
        "El cobro supera el máximo por pago que firmaste en el mandato.",
        "Con este cobro se pasaría del total que firmaste en el mandato.",
      ]);
    });

    it("mandato: suspendido por retención o vencido", () => {
      const e = base();
      e.mandato = { firmaValida: true, verificacion: verificarMandato({ ...mandatoBase, estado: "suspendido" }, { ...op, fecha: "2027-01-05" }) };
      const r = evaluarPagoPreparado(e);
      expect(r.motivosBloqueo).toEqual([
        "El mandato no está vigente (está suspendido, revocado o expirado).",
        "El mandato ya venció. Firma uno nuevo en Mandatos.",
      ]);
    });

    it("segunda aprobación: sobre $300.000 queda pendiente y bloquea; aprobada lo libera", () => {
      const e = base();
      e.cobro = { ...e.cobro, monto: 360_188 };
      e.boleta = { ...e.boleta!, bruto: 425_000, liquido: 360_188 };
      e.mandato = { firmaValida: true, verificacion: verificarMandato(mandatoBase, { ...op, monto: 360_188 }) };
      const r = evaluarPagoPreparado(e);
      expect(r.estado).toBe("bloqueado");
      expect(r.verificaciones).toMatchObject({ serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "pendiente" });
      expect(r.motivosBloqueo).toEqual(["Pagos sobre $300.000 necesitan una segunda aprobación: vuelve a iniciar sesión para confirmarlo."]);
      e.segundaAprobacion = { otorgada: true };
      expect(evaluarPagoPreparado(e)).toMatchObject({ estado: "listo", verificaciones: { segundaAprobacion: "aprobada" } });
    });

    it("segunda aprobación: justo $300.000 no la requiere", () => {
      const e = base();
      e.cobro = { ...e.cobro, monto: UMBRALES_PAGO.segundaAprobacion };
      e.boleta = { ...e.boleta!, liquido: UMBRALES_PAGO.segundaAprobacion };
      e.mandato = { firmaValida: true, verificacion: verificarMandato(mandatoBase, { ...op, monto: UMBRALES_PAGO.segundaAprobacion }) };
      expect(evaluarPagoPreparado(e)).toMatchObject({ estado: "listo", verificaciones: { segundaAprobacion: "no_requerida" } });
    });
  });

  describe("condiciones del cobro", () => {
    it("sin link https o ya pagado: bloqueado", () => {
      const e = base();
      e.cobro = { ...e.cobro, url: "javascript:alert(1)" };
      expect(evaluarPagoPreparado(e).motivosBloqueo).toEqual(["El cobro no tiene un link de pago seguro de Payku."]);
      const p = base();
      p.cobro = { ...p.cobro, estado: "pagado" };
      expect(evaluarPagoPreparado(p)).toMatchObject({ estado: "bloqueado", motivosBloqueo: ["Este cobro ya no está esperando pago."] });
    });

    it("solo checkouts de *.payku.cl; el host mock del seed solo si se permite", () => {
      expect(urlDePagoPermitida("https://des.payku.cl/c/abc")).toBe(true);
      expect(urlDePagoPermitida("https://app.payku.cl/x")).toBe(true);
      expect(urlDePagoPermitida("https://payku.cl/x")).toBe(true);
      for (const mala of [
        "http://des.payku.cl/c/abc",
        "https://payku.cl.evil.com/x",
        "https://evilpayku.cl/x",
        "https://user:pass@des.payku.cl/x",
        "https://des.payku.cl:8443/x",
        "https://pagos.mock.kuadrai.test/c/x",
        "no es url",
        undefined,
      ]) {
        expect(urlDePagoPermitida(mala), String(mala)).toBe(false);
      }
      expect(urlDePagoPermitida("https://pagos.mock.kuadrai.test/c/x", { permitirHostMock: true })).toBe(true);
      expect(urlDePagoPermitida("https://checkout.mock.kuadrai.test/mock_KUA-1", { permitirHostMock: true })).toBe(true);
      expect(urlDePagoPermitida("https://checkout.mock.kuadrai.test/mock_KUA-1")).toBe(false);
      expect(urlDePagoPermitida("https://otro.mock.kuadrai.test/c/x", { permitirHostMock: true })).toBe(false);

      const e = base();
      e.cobro = { ...e.cobro, url: "https://pagos.mock.kuadrai.test/c/x" };
      expect(evaluarPagoPreparado(e).estado).toBe("bloqueado");
      e.permitirHostMock = true;
      expect(evaluarPagoPreparado(e).estado).toBe("listo");
      e.cobro = { ...e.cobro, url: "https://phishing.example/payku" };
      expect(evaluarPagoPreparado(e).motivosBloqueo).toEqual(["El cobro no tiene un link de pago seguro de Payku."]);
    });

    it("monto no entero o sobre el máximo por operación: bloqueado", () => {
      const e = base();
      e.cobro = { ...e.cobro, monto: 1_200_000 };
      expect(evaluarPagoPreparado(e).estado).toBe("bloqueado");
      expect(evaluarPagoPreparado(e).motivosBloqueo[0]).toBe("El cobro supera el máximo por pago de kuadrAI ($1.000.000).");
      const f = base();
      f.cobro = { ...f.cobro, monto: 1000.5 };
      expect(evaluarPagoPreparado(f).estado).toBe("bloqueado");
    });

    it("motivos de 300 caracteres como máximo (esquema)", () => {
      const e = base();
      e.riesgo = { retencionActiva: false, alertasAbiertas: 0, senales: Array.from({ length: 20 }, (_, i) => ({ codigo: `s${i}`, puntos: 5, descripcion: "Señal de riesgo de prueba con una descripción larga." })) };
      for (const m of evaluarPagoPreparado(e).motivosBloqueo) expect(m.length).toBeLessThanOrEqual(300);
    });
  });
});

describe("máximo diario por destinatario (mover-plata-cl §3)", () => {
  const tope = UMBRALES_PAGO.maximoDiarioPorDestinatario;

  it("el tope es $2.000.000", () => {
    expect(tope).toBe(2_000_000);
  });

  it("justo en el tope queda listo", () => {
    const e = base();
    e.acumuladoDiarioDestinatario = tope - e.cobro.monto;
    expect(evaluarPagoPreparado(e).estado).toBe("listo");
  });

  it("un peso sobre el tope bloquea, explica lo que queda y no toca las verificaciones", () => {
    const e = base();
    e.acumuladoDiarioDestinatario = tope - e.cobro.monto + 1;
    const r = evaluarPagoPreparado(e);
    expect(r.estado).toBe("bloqueado");
    expect(r.verificaciones).toMatchObject({ serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true });
    expect(r.motivosBloqueo).toHaveLength(1);
    expect(r.motivosBloqueo[0]).toMatch(/máximo diario/);
  });

  it("muchos pagos chicos a la misma persona no pasan el tope", () => {
    const e = base();
    e.acumuladoDiarioDestinatario = 9 * e.cobro.monto; // 1.944.999 + 216.112 > 2.000.000
    expect(evaluarPagoPreparado(e).estado).toBe("bloqueado");
  });

  it.each([[-1], [1.5], [Number.NaN], [Number.MAX_SAFE_INTEGER + 1]])("acumulado inválido (%s) falla cerrado", (n) => {
    const e = base();
    e.acumuladoDiarioDestinatario = n;
    const r = evaluarPagoPreparado(e);
    expect(r.estado).toBe("bloqueado");
    expect(r.motivosBloqueo.join(" ")).toMatch(/cuánto llevas pagado hoy/);
  });
});
