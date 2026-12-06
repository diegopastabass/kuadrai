import { describe, expect, it } from "vitest";
import { MONTO_MAXIMO_COBRO_CLP } from "./politica";
import { FormularioCobroSchema, hayUrlPublica, REGEX_REFERENCIA, erroresPorCampo, generarReferencia, leerFormularioCobro, urlsDeCobro } from "./esquemas";

function form(campos: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
}

describe("FormularioCobroSchema", () => {
  it.each([
    ["18000", 18_000],
    ["18.000", 18_000],
    ["$18.000", 18_000],
    [" 1.250.000 ", 1_250_000],
  ])("acepta el monto %j como entero CLP", (monto, esperado) => {
    const r = FormularioCobroSchema.parse({ monto, asunto: "Taller", emailPagador: "Pagador@Correo.kuadrai.test" });
    expect(r.monto).toBe(esperado);
    expect(r.emailPagador).toBe("pagador@correo.kuadrai.test");
  });

  it.each(["0", "-100", "18000,5", "18000.5", "1e5", "abc", "", "18.00", "999999999999999"])("rechaza el monto %j", (monto) => {
    expect(FormularioCobroSchema.safeParse({ monto, asunto: "Taller", emailPagador: "a@b.cl" }).success).toBe(false);
  });

  it("tope por cobro de MONTO_MAXIMO_COBRO_CLP ($5.000.000) con mensaje claro", () => {
    const base = { asunto: "Taller", emailPagador: "a@b.cl" };
    expect(FormularioCobroSchema.parse({ ...base, monto: "5.000.000" }).monto).toBe(MONTO_MAXIMO_COBRO_CLP);
    const r = FormularioCobroSchema.safeParse({ ...base, monto: "5.000.001" });
    expect(r.success).toBe(false);
    if (!r.success) expect(erroresPorCampo(r.error).monto).toBe("El monto máximo por cobro es $5.000.000.");
  });

  it("exige asunto y email válidos, con errores por campo", () => {
    const r = FormularioCobroSchema.safeParse(leerFormularioCobro(form({ monto: "1000", asunto: "  ", emailPagador: "no-es-correo" })));
    expect(r.success).toBe(false);
    if (r.success) return;
    const e = erroresPorCampo(r.error);
    expect(Object.keys(e).sort()).toEqual(["asunto", "emailPagador"]);
  });

  it("un campo ausente o un archivo cuenta como vacío", () => {
    const f = new FormData();
    f.set("monto", new Blob(["1000"]));
    expect(leerFormularioCobro(f)).toEqual({ monto: "", asunto: "", emailPagador: "" });
  });
});

describe("generarReferencia", () => {
  it("produce KUA-XXXXXX sin caracteres ambiguos", () => {
    for (let i = 0; i < 200; i++) expect(generarReferencia()).toMatch(REGEX_REFERENCIA);
    expect(generarReferencia(() => 0)).toBe("KUA-AAAAAA");
  });
});

describe("urlsDeCobro", () => {
  const N = { cobroId: "chg_1", firma: "ab".repeat(32) };
  it("en local no hay urlnotify (el port exige https)", () => {
    expect(urlsDeCobro(undefined, N)).toEqual({ urlRetorno: "http://localhost:3000/pago/exitoso" });
  });

  it("con origen https agrega el webhook", () => {
    expect(urlsDeCobro("https://app.kuadrai.test, http://localhost:3000", N)).toEqual({
      urlRetorno: "https://app.kuadrai.test/pago/exitoso",
      urlNotificacion: `https://app.kuadrai.test/api/webhooks/payku?c=chg_1&t=${"ab".repeat(32)}`,
    });
  });

  it("hayUrlPublica solo con origen https", () => {
    expect(hayUrlPublica(undefined)).toBe(false);
    expect(hayUrlPublica("http://localhost:3000")).toBe(false);
    expect(hayUrlPublica("https://app.kuadrai.test")).toBe(true);
  });

  it("ignora configuraciones inválidas o peligrosas", () => {
    expect(urlsDeCobro("javascript:alert(1)", N)).toEqual({ urlRetorno: "http://localhost:3000/pago/exitoso" });
    expect(urlsDeCobro("no es url", N)).toEqual({ urlRetorno: "http://localhost:3000/pago/exitoso" });
  });
});
