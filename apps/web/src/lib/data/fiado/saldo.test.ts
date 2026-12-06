import { describe, expect, it } from "vitest";
import type { Charge } from "@kuadrai/shared";
import { textoRecordatorio } from "./recordatorio";
import { calcularSaldo, evaluarCargo, type CobroParaSaldo, type LibretaParaSaldo } from "./saldo";

const libreta = (extra: Partial<LibretaParaSaldo> = {}): LibretaParaSaldo => ({ id: "l1", ownerUid: "u1", saldo: 20_000, movimientos: [], ...extra });
const cobro = (id: string, monto: number, estado: Charge["estado"], extra: Partial<CobroParaSaldo> = {}): CobroParaSaldo => ({
  id, ownerUid: "u1", monto, estado, origen: { tipo: "fiado", id: "l1" }, ...extra,
});

describe("calcularSaldo", () => {
  it("sin cobros, el saldo es el de la libreta", () => {
    expect(calcularSaldo(libreta(), [])).toEqual({ saldoLibreta: 20_000, abonadoPorLink: 0, saldo: 20_000, enCurso: 0, disponibleParaLink: 20_000 });
  });

  it("descuenta los cobros pagados o conciliados y separa los en curso", () => {
    const s = calcularSaldo(libreta(), [cobro("c1", 5_000, "pagado"), cobro("c2", 3_000, "conciliado"), cobro("c3", 4_000, "enviado"), cobro("c4", 1_000, "pendiente"), cobro("c5", 9_000, "rechazado"), cobro("c6", 9_000, "anulado")]);
    expect(s).toMatchObject({ abonadoPorLink: 8_000, saldo: 12_000, enCurso: 5_000, disponibleParaLink: 7_000 });
  });

  it("no descuenta dos veces un cobro que la libreta ya registró (seed)", () => {
    const l = libreta({ saldo: 7_000, movimientos: [{ id: "m1", tipo: "abono", monto: 5_000, detalle: "x", chargeId: "c1", creadoEn: 1 }] });
    expect(calcularSaldo(l, [cobro("c1", 5_000, "pagado")]).saldo).toBe(7_000);
  });

  it("ignora cobros de otra libreta, de otro dueño, de otro origen o repetidos", () => {
    const s = calcularSaldo(libreta(), [
      cobro("x1", 1_000, "pagado", { origen: { tipo: "fiado", id: "otra" } }),
      cobro("x2", 1_000, "pagado", { ownerUid: "intruso" }),
      cobro("x3", 1_000, "pagado", { origen: { tipo: "venta_chat", id: "l1" } }),
      cobro("c1", 2_000, "pagado"),
      cobro("c1", 2_000, "pagado"),
    ]);
    expect(s.saldo).toBe(18_000);
  });

  it("si pagaron de más queda saldo a favor y nada disponible para links", () => {
    const s = calcularSaldo(libreta({ saldo: 3_000 }), [cobro("c1", 5_000, "pagado")]);
    expect(s).toMatchObject({ saldo: -2_000, disponibleParaLink: 0 });
  });
});

describe("evaluarCargo", () => {
  it("sin tope todo pasa", () => expect(evaluarCargo(1_000_000, undefined, 5_000)).toEqual({ ok: true }));
  it("justo en el tope pasa", () => expect(evaluarCargo(25_000, 30_000, 5_000)).toEqual({ ok: true }));
  it("sobre el tope se rechaza e informa el máximo", () => expect(evaluarCargo(25_000, 30_000, 5_001)).toEqual({ ok: false, motivo: "supera_tope", maximo: 5_000 }));
  it("con saldo ya sobre el tope, el máximo es 0", () => expect(evaluarCargo(40_000, 30_000, 1)).toEqual({ ok: false, motivo: "supera_tope", maximo: 0 }));
});

describe("textoRecordatorio", () => {
  it("es amable, trae el saldo y saluda por el primer nombre", () => {
    const t = textoRecordatorio({ nombre: "Josefa R.", saldoClp: "$7.000" });
    expect(t).toMatch(/^Hola Josefa,/);
    expect(t).toContain("$7.000");
    expect(t).toContain("¡Gracias!");
    expect(t).not.toContain("http");
  });

  it("conserva el honorífico y agrega solo links https", () => {
    expect(textoRecordatorio({ nombre: "Don Pepe", saldoClp: "$1" })).toMatch(/^Hola Don Pepe,/);
    expect(textoRecordatorio({ nombre: "Ana", saldoClp: "$1", url: "https://des.payku.cl/x" })).toContain("https://des.payku.cl/x");
    expect(textoRecordatorio({ nombre: "Ana", saldoClp: "$1", url: "javascript:alert(1)" })).not.toContain("javascript");
  });
});
