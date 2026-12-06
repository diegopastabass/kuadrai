import { describe, expect, it } from "vitest";
import { AlertSchema, type EvidenciaCompra } from "@kuadrai/shared";
import { AlertIdSchema, LevantarRetencionSchema, ResponderAlertaSchema, explicarEvidencia, resumenAlerta, textoMultiplo } from "./esquemas";

const evidencia: EvidenciaCompra = {
  movimientoId: "mov-1",
  fecha: "2026-12-02",
  monto: 2_000_000,
  referenciaMensual: 100_000,
  multiploX100: 2000,
  mesesHistoria: 6,
  categoria: "electronica",
  reglas: ["monto_fuera_de_patron", "categoria_nueva", "comercio_nuevo"],
};

describe("presentación de alertas", () => {
  it("textoMultiplo sin float", () => {
    expect(textoMultiplo(2000)).toBe("20 veces");
    expect(textoMultiplo(2614)).toBe("26 veces");
    expect(textoMultiplo(350)).toBe("3,5 veces");
    expect(textoMultiplo(500)).toBe("5 veces");
    expect(textoMultiplo(100)).toBe("1 vez");
  });

  it("explica en lenguaje simple y sin glosa", () => {
    const frases = explicarEvidencia(evidencia);
    expect(frases[0]).toMatch(/^Esta compra es 20 veces lo que sueles gastar en un mes\./);
    expect(frases[0]).toMatch(/6 meses/);
    expect(frases).toContain("Nunca habías comprado en esta categoría (electronica).");
    expect(frases).toContain("Es la primera vez que vemos este comercio en tus movimientos.");
    const resumen = resumenAlerta(evidencia);
    expect(resumen).toMatch(/02-12-2026/);
    expect(resumen.length).toBeLessThanOrEqual(300);
    expect(AlertSchema.shape.resumen.safeParse(resumen).success).toBe(true);
  });

  it("entradas estrictas", () => {
    const id = `cs-${"a".repeat(40)}`;
    expect(AlertIdSchema.safeParse(id).success).toBe(true);
    expect(AlertIdSchema.safeParse(`cs-${"A".repeat(40)}`).success).toBe(false);
    expect(ResponderAlertaSchema.safeParse({ alertId: id, respuesta: "fui_yo" }).success).toBe(true);
    expect(ResponderAlertaSchema.safeParse({ alertId: id, respuesta: "fui_yo", extra: 1 }).success).toBe(false);
    expect(LevantarRetencionSchema.safeParse({ alertId: id, confirmoContactoConBanco: false }).success).toBe(false);
  });
});
