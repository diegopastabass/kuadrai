import { describe, expect, it } from "vitest";
import {
  ConsentimientoInvalidoError,
  MovimientoCuentaSchema,
  SaldoCuentaSchema,
  TitularCuentaSchema,
} from "@kuadrai/shared";
import {
  MockOpenFinanceAdapter,
  crearOpenFinanceProvider,
  fechaSantiago,
  type ConsentimientoVerificado,
} from "./index";

// 2026-12-05 a mediodía en Santiago (UTC-3 en verano).
const AHORA = new Date("2026-12-05T15:00:00Z");
const reloj = () => AHORA;

const VIGENTE: ConsentimientoVerificado = {
  estado: "autorizado",
  vigenteHasta: "2027-03-05",
  alcances: ["saldos", "transacciones", "titular"],
};

function adapterCon(consentimientos: Record<string, ConsentimientoVerificado>) {
  return new MockOpenFinanceAdapter({ verificarConsentimiento: (id) => consentimientos[id], reloj });
}

async function codigoDe(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (e) {
    if (e instanceof ConsentimientoInvalidoError) return e.codigo;
    throw e;
  }
  throw new Error("se esperaba ConsentimientoInvalidoError");
}

// RUT completo con o sin puntos (7-8 dígitos + DV) y números de cuenta largos.
const RUT_COMPLETO = /\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/;
const CUENTA_COMPLETA = /\d{6,}/;

describe("MockOpenFinanceAdapter", () => {
  it("sin consentimiento: inexistente", async () => {
    const a = adapterCon({});
    expect(await codigoDe(a.obtenerSaldos("nope"))).toBe("inexistente");
    expect(await codigoDe(a.obtenerMovimientos("nope", "2026-11-01", "2026-12-05"))).toBe("inexistente");
    expect(await codigoDe(a.obtenerTitular("nope"))).toBe("inexistente");
  });

  it("pendiente o rechazado: no hay autorización", async () => {
    const a = adapterCon({
      p: { ...VIGENTE, estado: "pendiente" },
      r: { ...VIGENTE, estado: "rechazado" },
    });
    expect(await codigoDe(a.obtenerSaldos("p"))).toBe("inexistente");
    expect(await codigoDe(a.obtenerSaldos("r"))).toBe("inexistente");
  });

  it("expirado por fecha (aunque diga autorizado) o por estado", async () => {
    const a = adapterCon({
      ayer: { ...VIGENTE, vigenteHasta: "2026-12-04" },
      marcado: { ...VIGENTE, estado: "expirado" },
    });
    expect(await codigoDe(a.obtenerSaldos("ayer"))).toBe("expirado");
    expect(await codigoDe(a.obtenerSaldos("marcado"))).toBe("expirado");
  });

  it("vale hasta el último día inclusive (un solo uso = hoy)", async () => {
    const a = adapterCon({ hoy: { ...VIGENTE, vigenteHasta: "2026-12-05" } });
    await expect(a.obtenerSaldos("hoy")).resolves.toHaveLength(2);
  });

  it("revocado", async () => {
    const a = adapterCon({ r: { ...VIGENTE, estado: "revocado" } });
    expect(await codigoDe(a.obtenerSaldos("r"))).toBe("revocado");
  });

  it("alcance faltante: cada operación exige su alcance", async () => {
    const a = adapterCon({
      soloSaldos: { ...VIGENTE, alcances: ["saldos"] },
      soloMovs: { ...VIGENTE, alcances: ["transacciones"] },
    });
    await expect(a.obtenerSaldos("soloSaldos")).resolves.toHaveLength(2);
    expect(await codigoDe(a.obtenerMovimientos("soloSaldos", "2026-11-01", "2026-12-05"))).toBe("alcance");
    expect(await codigoDe(a.obtenerTitular("soloSaldos"))).toBe("alcance");
    expect(await codigoDe(a.obtenerSaldos("soloMovs"))).toBe("alcance");
  });

  it("camino feliz: datos válidos, deterministas, enteros y enmascarados", async () => {
    const a = adapterCon({ ok: VIGENTE });
    const saldos = await a.obtenerSaldos("ok");
    const movs = await a.obtenerMovimientos("ok", "2026-11-05", "2026-12-05");
    const titular = await a.obtenerTitular("ok");

    for (const s of saldos) {
      expect(SaldoCuentaSchema.safeParse(s).success).toBe(true);
      expect(s.cuentaEnmascarada).toMatch(/^\*{4}\d{4}$/);
      expect(Number.isSafeInteger(s.disponible)).toBe(true);
      expect(s.fecha).toBe("2026-12-05");
    }
    expect(movs.length).toBeGreaterThan(0);
    for (const m of movs) {
      expect(MovimientoCuentaSchema.safeParse(m).success).toBe(true);
      expect(Number.isSafeInteger(m.monto)).toBe(true);
      expect(m.fecha >= "2026-11-05" && m.fecha <= "2026-12-05").toBe(true);
    }
    expect(TitularCuentaSchema.safeParse(titular).success).toBe(true);

    // Solo campos de texto (los montos son números y pueden tener 6+ dígitos).
    const textos = [
      ...saldos.flatMap((s) => [s.cuentaId, s.cuentaEnmascarada]),
      ...movs.flatMap((m) => [m.cuentaId, m.glosaEnmascarada]),
      titular.nombre,
      titular.rutEnmascarado,
    ];
    for (const t of textos) {
      expect(t).not.toMatch(RUT_COMPLETO);
      expect(t).not.toMatch(CUENTA_COMPLETA);
    }

    // Determinista: otro adapter con el mismo reloj entrega lo mismo.
    const b = adapterCon({ ok: VIGENTE });
    expect(await b.obtenerMovimientos("ok", "2026-11-05", "2026-12-05")).toEqual(movs);
  });

  it("filtra por rango y rechaza rangos inválidos", async () => {
    const a = adapterCon({ ok: VIGENTE });
    const semana = await a.obtenerMovimientos("ok", "2026-11-29", "2026-12-05");
    expect(semana.every((m) => m.fecha >= "2026-11-29")).toBe(true);
    await expect(a.obtenerMovimientos("ok", "2026-12-05", "2026-11-01")).rejects.toThrow(RangeError);
    await expect(a.obtenerMovimientos("ok", "05-12-2026", "2026-12-05")).rejects.toThrow();
  });

  it("revocar: el acceso se corta en cuanto la fuente de verdad dice revocado", async () => {
    const fuente: Record<string, ConsentimientoVerificado> = { ok: { ...VIGENTE } };
    const a = adapterCon(fuente);
    await expect(a.obtenerSaldos("ok")).resolves.toHaveLength(2);
    // Lo que hace la app: marca revocado en Firestore y luego llama revocar.
    fuente.ok = { ...VIGENTE, estado: "revocado" };
    await expect(a.revocar("ok")).resolves.toBeUndefined();
    expect(await codigoDe(a.obtenerSaldos("ok"))).toBe("revocado");
    expect(await codigoDe(a.obtenerMovimientos("ok", "2026-11-01", "2026-12-05"))).toBe("revocado");
  });

  it("crearOpenFinanceProvider devuelve el mock", () => {
    const p = crearOpenFinanceProvider({}, { verificarConsentimiento: () => null });
    expect(p.nombre).toBe("mock");
    expect(p).toBeInstanceOf(MockOpenFinanceAdapter);
  });

  it("fechaSantiago usa la zona de Chile", () => {
    // 02:00 UTC del 6 de diciembre = 23:00 del 5 en Santiago (UTC-3).
    expect(fechaSantiago(new Date("2026-12-06T02:00:00Z"))).toBe("2026-12-05");
  });
});
