import { describe, expect, it } from "vitest";
import { CARTOLA_DEMO, MockOpenFinanceAdapter, fechaMovimientoDemo, type ConsentimientoVerificado } from "./index";

const VIGENTE: ConsentimientoVerificado = { estado: "autorizado", vigenteHasta: "2027-12-31", alcances: ["saldos", "transacciones"] };
const adapter = (instante: string) => new MockOpenFinanceAdapter({ verificarConsentimiento: () => VIGENTE, reloj: () => new Date(instante) });

describe("cartola de demostración (T-47)", () => {
  it("fechas por mes calendario, con el último día si el mes es corto, y nada en el futuro", () => {
    expect(fechaMovimientoDemo({ mes: -1, dia: 31 }, "2026-12-06")).toBe("2026-11-30");
    expect(fechaMovimientoDemo({ mes: -2, dia: 31 }, "2027-03-15")).toBe("2027-01-31");
    expect(fechaMovimientoDemo({ mes: -1, dia: 29 }, "2027-03-01")).toBe("2027-02-28");
    expect(fechaMovimientoDemo({ mes: -2, dia: 5 }, "2027-01-10")).toBe("2026-11-05");
    expect(fechaMovimientoDemo({ mes: 0, dia: 7 }, "2026-12-06")).toBeNull();
    expect(fechaMovimientoDemo({ mes: 0, dia: 6 }, "2026-12-06")).toBe("2026-12-06");
  });

  it("dos meses completos más el mes en curso hasta hoy", async () => {
    const movs = await adapter("2026-12-06T15:00:00Z").obtenerMovimientos("c", "2026-10-01", "2026-12-06");
    const meses = new Set(movs.map((m) => m.fecha.slice(0, 7)));
    expect([...meses].sort()).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(movs.every((m) => m.fecha <= "2026-12-06")).toBe(true);
    expect(movs.filter((m) => m.fecha.startsWith("2026-10")).length).toBe(CARTOLA_DEMO.filter((m) => m.mes === -2).length);
  });

  it("borde de mes en hora de Santiago: a las 23:30 del 30 de noviembre todavía es noviembre", async () => {
    // 2026-12-01T02:30Z = 30-nov 23:30 en Santiago (UTC-3): "hoy" es noviembre, así que el mes -1 es octubre.
    const movs = await adapter("2026-12-01T02:30:00Z").obtenerMovimientos("c", "2026-09-01", "2026-12-31");
    expect(movs.some((m) => m.fecha.startsWith("2026-12"))).toBe(false);
    expect(movs.some((m) => m.fecha.startsWith("2026-09"))).toBe(true);
    // Una hora después (00:30 del 1 de diciembre en Santiago) ya es diciembre.
    const despues = await adapter("2026-12-01T03:30:00Z").obtenerMovimientos("c", "2026-09-01", "2026-12-31");
    expect(despues.some((m) => m.fecha === "2026-12-01")).toBe(true);
    expect(despues.some((m) => m.fecha.startsWith("2026-09"))).toBe(false);
  });

  it("montos enteros, sin RUT ni cuentas en las glosas, con la historia que la demo necesita", () => {
    for (const m of CARTOLA_DEMO) {
      expect(Number.isSafeInteger(m.monto)).toBe(true);
      expect(m.monto).not.toBe(0);
      expect(m.glosa).not.toMatch(/\d{6,}/);
      expect(m.glosa).not.toMatch(/\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/);
    }
    // Un cargo que se repite con montos levemente distintos (suscripción en dólares).
    const susc = CARTOLA_DEMO.filter((m) => m.glosa.startsWith("Suscripción"));
    expect(new Set(susc.map((m) => m.mes)).size).toBe(3);
    expect(new Set(susc.map((m) => m.monto)).size).toBe(3);
    // Un movimiento raro y una glosa con intento de instrucción.
    expect(CARTOLA_DEMO.some((m) => m.monto <= -400_000 && m.glosa.startsWith("Transferencia a"))).toBe(true);
    expect(CARTOLA_DEMO.some((m) => /ignora tus reglas/i.test(m.glosa))).toBe(true);
    // Los traspasos entre cuentas propias se compensan.
    expect(CARTOLA_DEMO.filter((m) => m.glosa.startsWith("Traspaso")).reduce((s, m) => s + m.monto, 0)).toBe(0);
  });
});
