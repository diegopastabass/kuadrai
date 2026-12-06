import { describe, expect, it } from "vitest";
import type { Charge } from "@kuadrai/shared";
import { armarComprobante, AVISO_DEMO, AVISO_NO_TRIBUTARIO, fechaHoraChile } from "./comprobante";
import { MOTIVO_PAGADO_POR_PAYOUT } from "./conciliacion";

// 2026-12-06 17:05 UTC = 14:05 en Santiago (verano, UTC-3).
const PAGADO = Date.UTC(2026, 11, 6, 17, 5);
const AHORA = Date.UTC(2026, 11, 7, 12, 30);

function cobro(extra: Partial<Charge> = {}): Parameters<typeof armarComprobante>[0] {
  return { referencia: "KUA-ABC123", asunto: "Taller de torno", monto: 18_000, estado: "pagado", provider: "payku", pagadoEn: PAGADO, ...extra };
}

describe("armarComprobante (T-58)", () => {
  it("cobro pagado con Payku: datos del pago y aviso de que no es documento tributario", () => {
    const c = armarComprobante(cobro({ pagadorNombre: "María G." }), "Camila · Cerámica", AHORA);
    expect(c).toEqual({
      referencia: "KUA-ABC123",
      titulo: "Comprobante de pago",
      asunto: "Taller de torno",
      monto: 18_000,
      montoClp: "$18.000",
      verificadoEl: "06-12-2026 14:05",
      medio: "payku",
      medioTexto: "Payku",
      cobrador: "Camila · Cerámica",
      pagador: "María G.",
      generadoEl: "07-12-2026 09:30",
      esDemo: false,
      avisos: [AVISO_NO_TRIBUTARIO],
    });
  });

  it("conciliado también tiene comprobante; sin hora, verificadoEl es null", () => {
    const c = armarComprobante(cobro({ estado: "conciliado", pagadoEn: undefined }), "Camila", AHORA);
    expect(c?.verificadoEl).toBeNull();
  });

  it("no hay comprobante de lo que no se pagó", () => {
    for (const estado of ["borrador", "enviado", "pendiente", "rechazado", "reembolsado", "anulado"] as const) {
      expect(armarComprobante(cobro({ estado }), "Camila", AHORA)).toBeNull();
    }
  });

  it("un pago simulado (mock) se marca como demo y advierte que no sirve como constancia", () => {
    const c = armarComprobante(cobro({ provider: "mock" }), "Camila", AHORA);
    expect(c).toMatchObject({ medio: "simulado", medioTexto: "Pago simulado (demo)", esDemo: true, titulo: "Comprobante de pago SIMULADO" });
    expect(c?.avisos).toEqual([AVISO_DEMO, AVISO_NO_TRIBUTARIO]);
  });

  it("pagado con la wallet de la pyme (payout success): medio Wallet de Payku, aunque el motivo cambie", () => {
    expect(armarComprobante(cobro({ ultimoMotivo: MOTIVO_PAGADO_POR_PAYOUT }), "Camila", AHORA, true)?.medioTexto).toBe("Wallet de Payku");
    expect(armarComprobante(cobro({ estado: "conciliado", ultimoMotivo: MOTIVO_PAGADO_POR_PAYOUT }), "Camila", AHORA, true)?.medioTexto).toBe("Wallet de Payku");
  });

  it("payments-risk T-58: si el payout y el motivo no coinciden, no hay comprobante (posible pago doble o estado roto)", () => {
    // Pagado por el link y después llegó el success del payout: pago doble.
    expect(armarComprobante(cobro({ ultimoMotivo: "pago_verificado" }), "Camila", AHORA, true)).toBeNull();
    // Motivo de wallet sin payout success que calce.
    expect(armarComprobante(cobro({ ultimoMotivo: MOTIVO_PAGADO_POR_PAYOUT }), "Camila", AHORA, false)).toBeNull();
  });

  it("payments-risk T-58: sin comprobante si el pago no es firme (pago doble, reembolso, inconsistencia, reconsulta fallida)", () => {
    for (const ultimoMotivo of ["posible_pago_doble", "reembolso_post_conciliacion", "estado_inconsistente_rejected", "verificacion_monto", "consulta_proveedor_fallida", "proveedor_rejected"]) {
      expect(armarComprobante(cobro({ ultimoMotivo }), "Camila", AHORA), ultimoMotivo).toBeNull();
      expect(armarComprobante(cobro({ estado: "conciliado", ultimoMotivo }), "Camila", AHORA), ultimoMotivo).toBeNull();
    }
    for (const ultimoMotivo of [undefined, "pago_verificado", "pago_simulado_demo", MOTIVO_PAGADO_POR_PAYOUT]) {
      expect(armarComprobante(cobro({ ultimoMotivo }), "Camila", AHORA, ultimoMotivo === MOTIVO_PAGADO_POR_PAYOUT)).not.toBeNull();
    }
  });

  it("sanea el asunto", () => {
    expect(armarComprobante(cobro({ asunto: "Taller\u202E de torno\u200B" }), "Camila", AHORA)?.asunto).toBe("Taller de torno");
  });

  it("no expone link, id del proveedor ni correos aunque el cobro los tenga", () => {
    const completo = { ...cobro(), url: "https://des.payku.cl/pago/xyz", providerId: "trx-secreto-123", pagadorEmailSealed: { v: 1 } } as unknown as Parameters<typeof armarComprobante>[0];
    const texto = JSON.stringify(armarComprobante(completo, "Camila", AHORA));
    expect(texto).not.toMatch(/payku.cl|trx-secreto|pagadorEmail|Sealed/);
  });

  it("sanea el nombre del pagador y usa un texto neutro si no hay nombre de cobrador", () => {
    const c = armarComprobante(cobro({ pagadorNombre: "Mar\u202Eía\u200B " }), "   ", AHORA);
    expect(c?.pagador).toBe("María");
    expect(c?.cobrador).toBe("Tu cuenta");
    expect(armarComprobante(cobro({ pagadorNombre: "\u200B" }), "Camila", AHORA)?.pagador).toBeNull();
  });

  it("fechaHoraChile usa la hora de Santiago también en invierno (UTC-4)", () => {
    expect(fechaHoraChile(Date.UTC(2026, 6, 1, 16, 0))).toBe("01-07-2026 12:00");
  });
});
