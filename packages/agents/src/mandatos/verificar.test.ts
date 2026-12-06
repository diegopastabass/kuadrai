import { describe, expect, it } from "vitest";
import { verificarMandato } from "./verificar";

const m = { estado: "vigente" as const, vigenteHasta: "2026-12-31", operaciones: ["aceptar_cobro" as const], contraparteIds: ["cp1"], maxPorOperacion: 450_000, maxTotal: 900_000, usadoTotal: 500_000 };
const op = { tipo: "aceptar_cobro" as const, contraparteId: "cp1", monto: 300_000, fecha: "2026-12-10" };

describe("verificarMandato", () => {
  it("acepta dentro de topes y suma lo usado", () => {
    expect(verificarMandato(m, op)).toEqual({ ok: true, usadoTotalNuevo: 800_000 });
  });
  it("rechaza con todos los motivos aplicables", () => {
    const r = verificarMandato({ ...m, estado: "revocado" }, { ...op, tipo: "emitir_cobro", contraparteId: "cp9", monto: 500_000, fecha: "2027-01-02" });
    expect(r).toEqual({ ok: false, motivos: ["mandato_no_vigente", "mandato_expirado", "operacion_no_autorizada", "contraparte_no_autorizada", "supera_maximo_por_operacion", "supera_maximo_total"] });
  });
  it("un mandato suspendido por una alerta de riesgo no habilita nada", () => {
    expect(verificarMandato({ ...m, estado: "suspendido" }, op)).toEqual({ ok: false, motivos: ["mandato_no_vigente"] });
  });
  it("monto no entero o no positivo", () => {
    expect(verificarMandato(m, { ...op, monto: 10.5 })).toEqual({ ok: false, motivos: ["monto_invalido"] });
    expect(verificarMandato(m, { ...op, monto: 0 })).toEqual({ ok: false, motivos: ["monto_invalido"] });
  });
});
