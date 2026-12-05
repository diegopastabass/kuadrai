import { describe, expect, it } from "vitest";
import { calcularRetencion, esDiaHabil, siguienteHabil, tasaRetencionBp, vencimientoF29 } from "./index";

describe("tablas de configuración", () => {
  it("retención por año (Ley 21.133) y ejemplo del SII", () => {
    expect(tasaRetencionBp("2026-03-10")).toBe(1525);
    expect(tasaRetencionBp("2027-01-01")).toBe(1600);
    expect(tasaRetencionBp("2031-05-01")).toBe(1700);
    expect(calcularRetencion(100_000, 1525)).toEqual({ bruto: 100_000, retencion: 15_250, liquido: 84_750 });
    expect(() => calcularRetencion(10.5, 1525)).toThrow();
  });
  it("días hábiles y feriados", () => {
    expect(esDiaHabil("2026-09-18")).toBe(false); // feriado
    expect(esDiaHabil("2026-12-05")).toBe(false); // sábado
    expect(esDiaHabil("2026-12-07")).toBe(true);
    expect(siguienteHabil("2026-12-25")).toBe("2026-12-28");
  });
  it("vencimiento del F29 corre al hábil siguiente", () => {
    expect(vencimientoF29("2026-11")).toBe("2026-12-21"); // 20-dic-2026 es domingo
    expect(vencimientoF29("2026-11", false)).toBe("2026-12-14"); // 12-dic sábado
  });
});
