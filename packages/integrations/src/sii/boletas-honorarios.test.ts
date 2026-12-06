/**
 * T-46: boletas de honorarios con el RUT del emisor aparte. Casos de borde de RUT,
 * BHE del MockSiiAdapter y el RCV marcado como no verificado.
 */
import { describe, expect, it } from "vitest";
import { calcularDv, DocumentoSiiSchema } from "@kuadrai/shared";
import { RCV_COLUMNAS_VERIFICADAS, rutEmisorNormalizado, tieneBoletasHonorarios } from "./boletas-honorarios";
import { crearSiiConnector } from "./fabrica";
import { MockSiiAdapter } from "./mock-sii-adapter";
import { ProveedorAdapter } from "./proveedor-adapter";
import { RcvArchivoAdapter } from "./rcv-archivo-adapter";

const HOY = "2026-12-05";
const consulta = (uid: string, desde = "2025-01-01", hasta = "2026-11-30") => ({ uid, desde, hasta, direccion: "todos" as const });
const mock = (extra: ConstructorParameters<typeof MockSiiAdapter>[0] = {}) => new MockSiiAdapter({ latenciaMs: 0, hoy: HOY, ...extra });

/** RUT sintético (ficticio) con su DV real. */
const CUERPO = 12_345_678;
const DV = calcularDv(CUERPO);
const RUT = `${CUERPO}-${DV}`;
/** Cuerpo cuyo DV es K (para probar la k minúscula). */
const CUERPO_K = (() => {
  for (let n = 10_000_000; ; n++) if (calcularDv(n) === "K") return n;
})();
const DV_MALO = DV === "0" ? "1" : "0";

describe("rutEmisorNormalizado", () => {
  it.each([
    ["con puntos y guion", "12.345.678-" + DV, RUT],
    ["sin puntos", RUT, RUT],
    ["sin guion", `${CUERPO}${DV}`, RUT],
    ["con espacios alrededor", `  ${RUT}  `, RUT],
    ["K minúscula", `${CUERPO_K}-k`, `${CUERPO_K}-K`],
    ["K minúscula con puntos", `${String(CUERPO_K).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-k`, `${CUERPO_K}-K`],
  ])("acepta %s y normaliza", (_caso, entrada, esperado) => {
    expect(rutEmisorNormalizado(entrada)).toBe(esperado);
  });

  it("ceros a la izquierda: con 8 dígitos se normalizan; con 9 dígitos el formato no es válido", () => {
    const cuerpo = 1_234_567;
    const r = `${cuerpo}-${calcularDv(cuerpo)}`;
    expect(rutEmisorNormalizado(`0${r}`)).toBe(r);
    expect(rutEmisorNormalizado(`00${r}`)).toBeNull();
  });

  it.each([
    ["DV que no calza (módulo 11)", `${CUERPO}-${DV_MALO}`],
    ["vacío", ""],
    ["solo espacios", "   "],
    ["cuerpo 0 (pasa el módulo 11 pero no es contribuyente)", "0-0"],
    ["letras", "abc-1"],
    ["fórmula de planilla", `=${RUT}`],
    ["dos guiones", `12-345-678-${DV}`],
    ["null", null],
    ["undefined", undefined],
  ])("rechaza %s", (_caso, entrada) => {
    expect(rutEmisorNormalizado(entrada as string | null | undefined)).toBeNull();
  });
});

describe("MockSiiAdapter.listarBoletasEmitidas", () => {
  it("cumple la capacidad FuenteBoletasHonorarios; el proveedor y el RCV no", () => {
    expect(tieneBoletasHonorarios(mock())).toBe(true);
    expect(tieneBoletasHonorarios(crearSiiConnector({}, { latenciaMs: 0 }))).toBe(true);
    expect(tieneBoletasHonorarios(new ProveedorAdapter())).toBe(false);
    expect(tieneBoletasHonorarios(new RcvArchivoAdapter("a;b", { direccion: "emitido" }))).toBe(false);
    expect(tieneBoletasHonorarios(null)).toBe(false);
    expect(tieneBoletasHonorarios({ listarBoletasEmitidas: "no es función" })).toBe(false);
  });

  it("devuelve solo BHE emitidas no anuladas, las mismas que listarDocumentos, con el RUT normalizado y verificado", async () => {
    const m = mock({ perfil: "freelancer" });
    const boletas = await m.listarBoletasEmitidas(consulta("seed-diego"), { rut: `12.345.678-${DV}` });
    const docs = (await m.listarDocumentos(consulta("seed-diego"))).filter(
      (d) => d.tipo.clase === "honorarios" && d.tipo.codigo === "BHE" && d.direccion === "emitido" && d.estadoPago !== "anulado",
    );
    expect(boletas.length).toBeGreaterThan(5);
    expect(boletas.map((b) => b.documento)).toEqual(docs);
    for (const b of boletas) {
      expect(b).toMatchObject({ rutEmisor: RUT, emisorVerificado: true });
      expect(DocumentoSiiSchema.safeParse(b.documento).success).toBe(true);
      // El documento sigue sin RUT: el del emisor va aparte.
      expect(JSON.stringify(b.documento)).not.toContain(String(CUERPO));
    }
    // Hay con y sin retención (cliente persona natural → PPM).
    expect(new Set(boletas.map((b) => b.conRetencion))).toEqual(new Set([true, false]));
    for (const b of boletas.filter((x) => !x.conRetencion)) expect(b.documento.contraparteNombre).toBe("Cliente persona natural");
  });

  it.each([
    ["sin RUT conocido", null],
    ["RUT inválido por módulo 11", `${CUERPO}-${DV_MALO}`],
    ["RUT vacío", ""],
    ["cuerpo 0", "0-0"],
  ])("%s: rutEmisor null y emisorVerificado false (las boletas igual salen)", async (_caso, rut) => {
    const boletas = await mock({ perfil: "freelancer" }).listarBoletasEmitidas(consulta("seed-diego"), { rut });
    expect(boletas.length).toBeGreaterThan(0);
    for (const b of boletas) expect(b).toMatchObject({ rutEmisor: null, emisorVerificado: false });
  });

  it("perfil pyme no tiene BHE emitidas (la BTE emitida no cuenta: su emisor no es quien cobra)", async () => {
    const m = mock({ perfil: "pyme" });
    expect(await m.listarBoletasEmitidas(consulta("seed-rodrigo"), { rut: RUT })).toEqual([]);
    const docs = await m.listarDocumentos(consulta("seed-rodrigo"));
    expect(docs.some((d) => d.tipo.clase === "honorarios" && d.tipo.codigo === "BTE" && d.direccion === "emitido")).toBe(true);
  });

  it("es determinista, no inventa boletas del futuro y respeta el rango", async () => {
    const a = await mock({ perfil: "freelancer" }).listarBoletasEmitidas(consulta("u-x", "2026-10-01", "2027-03-31"), { rut: RUT });
    const b = await mock({ perfil: "freelancer" }).listarBoletasEmitidas(consulta("u-x", "2026-10-01", "2027-03-31"), { rut: RUT });
    expect(a).toEqual(b);
    for (const x of a) {
      expect(x.documento.fechaEmision >= "2026-10-01").toBe(true);
      expect(x.documento.fechaEmision <= HOY).toBe(true);
    }
  });

  it("si el SII simulado falla, lanza el mismo error que los demás métodos", async () => {
    await expect(mock({ perfil: "freelancer", error: "timeout" }).listarBoletasEmitidas(consulta("seed-diego"), { rut: RUT })).rejects.toMatchObject({ codigo: "timeout" });
  });

  it("valida la consulta (rango invertido o uid vacío)", async () => {
    await expect(mock().listarBoletasEmitidas({ uid: "", desde: "2026-01-01", hasta: "2026-02-01", direccion: "todos" }, { rut: RUT })).rejects.toThrow();
  });
});

describe("RCV: columnas no verificadas", () => {
  const ENCABEZADO = "Nro;Tipo Doc;Tipo Venta;RUT Cliente;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;Monto IVA;Monto Total";
  const fila = (tipo: string, rut: string, folio = "10") => ["1", tipo, "Del Giro", rut, "Cliente Demo SpA", folio, "15/10/2026", "0", "100.000", "19.000", "119.000"].join(";");

  it("el adapter se declara no verificado", () => {
    expect(RCV_COLUMNAS_VERIFICADAS).toBe(false);
    expect(new RcvArchivoAdapter(`${ENCABEZADO}\n${fila("33", RUT)}`, { direccion: "emitido" }).columnasVerificadas).toBe(false);
  });

  it("una BHE en el RCV no se importa (tipo no soportado): el RCV nunca crea boletas de honorarios", () => {
    const r = new RcvArchivoAdapter([ENCABEZADO, fila("BHE", RUT, "1"), fila("71", RUT, "2"), fila("33", RUT, "3")].join("\n"), { direccion: "emitido" }).procesar();
    expect(r.filas.map((f) => f.documento.folio)).toEqual(["3"]);
    expect(r.errores).toEqual([
      { fila: 1, codigo: "tipo_no_soportado", campo: "tipoDoc" },
      { fila: 2, codigo: "tipo_no_soportado", campo: "tipoDoc" },
    ]);
    for (const f of r.filas) expect(f.documento.tipo.clase).toBe("dte");
  });

  it.each(["=", "+", "-", "@"])("una celda RUT que empieza con %s invalida la fila (inyección CSV)", (c) => {
    const r = new RcvArchivoAdapter([ENCABEZADO, fila("33", `${c}${RUT}`)].join("\n"), { direccion: "emitido" }).procesar();
    expect(r.filas).toEqual([]);
    expect(r.errores[0]).toMatchObject({ fila: 1, codigo: "celda_peligrosa" });
  });

  it("RUT vacío o con DV malo: fila rechazada sin el contenido", () => {
    const r = new RcvArchivoAdapter([ENCABEZADO, fila("33", ""), fila("33", `${CUERPO}-${DV_MALO}`)].join("\n"), { direccion: "emitido" }).procesar();
    expect(r.filas).toEqual([]);
    expect(r.errores).toEqual([
      { fila: 1, codigo: "rut_invalido", campo: "rut" },
      { fila: 2, codigo: "rut_invalido", campo: "rut" },
    ]);
    expect(JSON.stringify(r.errores)).not.toContain(String(CUERPO));
  });

  it("sin la columna de RUT, el archivo completo se rechaza (columnas_faltantes)", () => {
    const sinRut = "Nro;Tipo Doc;Razon Social;Folio;Fecha Docto;Monto Total\n1;33;X;10;15/10/2026;119.000";
    expect(() => new RcvArchivoAdapter(sinRut, { direccion: "emitido" }).procesar()).toThrow(expect.objectContaining({ codigo: "columnas_faltantes" }));
  });
});
