import { describe, expect, it } from "vitest";
import { RETENCION_HONORARIOS_BP, calcularRetencion } from "@kuadrai/shared";
import { ANIOS_CALCULADORA, MONTO_MAXIMO, MontoInvalido, brutoParaLiquido, calcularBoleta, tasaDelAnio } from "./calculadora";

/** Generador determinista (LCG) para recorrer muchos montos sin aleatoriedad real. */
function montos(n: number, semilla = 42): number[] {
  const out: number[] = [];
  let x = semilla;
  for (let i = 0; i < n; i++) {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
    out.push(x % 5_000_000);
  }
  return out;
}

describe("tasas por año (tabla de @kuadrai/shared)", () => {
  it("2026 = 15,25 %, 2027 = 16 %, 2028 = 17 %", () => {
    expect(ANIOS_CALCULADORA.map(tasaDelAnio)).toEqual([1525, 1600, 1700]);
    expect(tasaDelAnio(2026)).toBe(RETENCION_HONORARIOS_BP[2026]);
  });
});

describe("desde bruto", () => {
  it("ejemplo del SII: $100.000 en 2026 → $15.250 → $84.750", () => {
    const r = calcularBoleta({ modo: "desde_bruto", monto: 100_000, anio: 2026, conRetencion: true });
    expect(r).toMatchObject({ bruto: 100_000, retencion: 15_250, liquido: 84_750, aRecibir: 84_750, aApartar: 0, tasaBp: 1525 });
    expect(r.fuente).toContain("Ley 21.133");
    expect(r.fuente).toContain("sii.cl");
    expect(r.formula.join(" ")).toContain("15,25 %");
  });

  it("sin retención: el cliente transfiere el bruto y tú apartas el PPM", () => {
    const r = calcularBoleta({ modo: "desde_bruto", monto: 100_000, anio: 2027, conRetencion: false });
    expect(r).toMatchObject({ bruto: 100_000, retencion: 16_000, liquido: 84_000, aRecibir: 100_000, aApartar: 16_000 });
    expect(r.formula.join(" ")).toContain("PPM");
  });
});

describe("desde líquido (cálculo inverso exacto)", () => {
  it("$500.000 líquidos en 2026, 2027 y 2028", () => {
    // 2026: la fórmula ceil(L × 10000 / (10000 − bp)) da 589.971, pero 589.970 ya deja $500.000 (retención 89.970,425 → 89.970).
    const esperado: Record<number, number> = { 2026: 589_970, 2027: 595_238, 2028: 602_410 };
    for (const anio of ANIOS_CALCULADORA) {
      const r = calcularBoleta({ modo: "desde_liquido", monto: 500_000, anio, conRetencion: true });
      expect(r.bruto).toBe(esperado[anio]);
      expect(r.liquido).toBeGreaterThanOrEqual(500_000);
      expect(calcularRetencion(r.bruto - 1, r.tasaBp).liquido).toBeLessThan(500_000);
    }
  });

  it("ida y vuelta para muchos montos y los tres años: bruto mínimo y líquido ≥ pedido", () => {
    for (const anio of ANIOS_CALCULADORA) {
      const bp = tasaDelAnio(anio);
      for (const liquido of [...montos(3000, anio), 1, 2, 3, 99, 100, 101, 999_999, 1_000_000]) {
        const { bruto, liquido: obtenido, diferencia } = brutoParaLiquido(liquido, bp);
        expect(obtenido).toBe(calcularRetencion(bruto, bp).liquido);
        expect(obtenido).toBeGreaterThanOrEqual(liquido);
        expect(diferencia).toBe(obtenido - liquido);
        expect(diferencia).toBeLessThanOrEqual(1);
        if (bruto > 0) expect(calcularRetencion(bruto - 1, bp).liquido).toBeLessThan(liquido);
      }
    }
  });

  it("desde bruto y de vuelta: el líquido de un bruto lleva a un bruto ≤ ese bruto con el mismo líquido", () => {
    for (const anio of ANIOS_CALCULADORA) {
      const bp = tasaDelAnio(anio);
      for (const bruto of montos(3000, anio + 7)) {
        const { liquido } = calcularRetencion(bruto, bp);
        const vuelta = brutoParaLiquido(liquido, bp);
        expect(vuelta.bruto).toBeLessThanOrEqual(bruto);
        expect(vuelta.liquido).toBe(liquido);
        expect(vuelta.diferencia).toBe(0);
      }
    }
  });

  it("el redondeo al peso nunca deja huecos: todo líquido se alcanza exacto (diferencia 0)", () => {
    for (const anio of ANIOS_CALCULADORA) {
      const bp = tasaDelAnio(anio);
      for (let l = 0; l <= 20_000; l++) expect(brutoParaLiquido(l, bp).diferencia).toBe(0);
    }
  });

  it("sin retención, el bruto es el mismo y lo que transfiere el cliente es el bruto", () => {
    const con = calcularBoleta({ modo: "desde_liquido", monto: 500_000, anio: 2026, conRetencion: true });
    const sin = calcularBoleta({ modo: "desde_liquido", monto: 500_000, anio: 2026, conRetencion: false });
    expect(sin.bruto).toBe(con.bruto);
    expect(sin.aRecibir).toBe(con.bruto);
    expect(sin.aApartar).toBe(con.retencion);
  });
});

describe("bordes", () => {
  it("0 → 0 en ambos sentidos", () => {
    for (const anio of ANIOS_CALCULADORA) {
      expect(calcularBoleta({ modo: "desde_bruto", monto: 0, anio, conRetencion: true })).toMatchObject({ bruto: 0, retencion: 0, liquido: 0 });
      expect(calcularBoleta({ modo: "desde_liquido", monto: 0, anio, conRetencion: true })).toMatchObject({ bruto: 0, retencion: 0, liquido: 0, diferencia: 0 });
    }
  });

  it("el máximo funciona en ambos sentidos con enteros seguros", () => {
    for (const anio of ANIOS_CALCULADORA) {
      const ida = calcularBoleta({ modo: "desde_bruto", monto: MONTO_MAXIMO, anio, conRetencion: true });
      expect(Number.isSafeInteger(ida.retencion)).toBe(true);
      const vuelta = calcularBoleta({ modo: "desde_liquido", monto: MONTO_MAXIMO, anio, conRetencion: true });
      expect(Number.isSafeInteger(vuelta.bruto)).toBe(true);
      expect(vuelta.liquido).toBeGreaterThanOrEqual(MONTO_MAXIMO);
      expect(calcularRetencion(vuelta.bruto - 1, vuelta.tasaBp).liquido).toBeLessThan(MONTO_MAXIMO);
    }
  });

  it("rechaza sobre el máximo, negativos y decimales", () => {
    for (const monto of [MONTO_MAXIMO + 1, -1, 10.5, Number.NaN]) {
      expect(() => calcularBoleta({ modo: "desde_bruto", monto, anio: 2026, conRetencion: true })).toThrow(MontoInvalido);
      expect(() => calcularBoleta({ modo: "desde_liquido", monto, anio: 2026, conRetencion: true })).toThrow(MontoInvalido);
    }
  });
});
