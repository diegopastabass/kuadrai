import { describe, expect, it, vi } from "vitest";
import { DocumentoSiiSchema, ObligacionSiiSchema, SiiNoDisponibleError, vencimientoF29 } from "@kuadrai/shared";
import { AVISO_IVA_DIGITAL, avisosDocumento, MockSiiAdapter, mesesEntre, minorAClp } from "./mock-sii-adapter";
import { crearSiiConnector } from "./fabrica";
import { ProveedorAdapter, ProveedorNoConfiguradoError } from "./proveedor-adapter";

const HOY = "2026-12-05";
const consulta = (uid: string, desde = "2026-01-01", hasta = "2026-12-31") => ({ uid, desde, hasta, direccion: "todos" as const });
const mock = (extra: ConstructorParameters<typeof MockSiiAdapter>[0] = {}) => new MockSiiAdapter({ latenciaMs: 0, hoy: HOY, ...extra });

describe("MockSiiAdapter", () => {
  it("es determinista por uid: dos instancias devuelven exactamente lo mismo", async () => {
    const a = await mock().listarDocumentos(consulta("seed-rodrigo"));
    const b = await mock().listarDocumentos(consulta("seed-rodrigo"));
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(20);
    const oa = await mock().listarObligaciones(consulta("seed-rodrigo"));
    expect(oa).toEqual(await mock().listarObligaciones(consulta("seed-rodrigo")));
  });

  it("uids distintos producen datos distintos", async () => {
    const a = await mock({ perfil: "pyme" }).listarDocumentos(consulta("uid-a"));
    const b = await mock({ perfil: "pyme" }).listarDocumentos(consulta("uid-b"));
    expect(a).not.toEqual(b);
  });

  it("un mes da lo mismo consultado solo o dentro de un rango mayor (idempotencia de la sincronización)", async () => {
    const solo = await mock().listarDocumentos(consulta("seed-camila", "2026-10-01", "2026-10-31"));
    const rango = await mock().listarDocumentos(consulta("seed-camila", "2026-08-01", "2026-11-30"));
    expect(rango.filter((d) => d.fechaEmision.startsWith("2026-10"))).toEqual(solo);
  });

  it("todo pasa por los esquemas, con montos enteros y sin RUT", async () => {
    for (const uid of ["seed-rodrigo", "seed-diego", "otro-uid"]) {
      const docs = await mock().listarDocumentos(consulta(uid));
      for (const d of docs) {
        expect(DocumentoSiiSchema.safeParse(d).success).toBe(true);
        for (const m of [d.neto, d.iva, d.exento, d.total]) expect(Number.isSafeInteger(m)).toBe(true);
        expect(d.total).toBe(d.neto + d.iva + d.exento);
        expect(d.origen).toBe("mock");
        expect(JSON.stringify(d)).not.toMatch(/\d{7,8}-[\dkK]/);
      }
      for (const o of await mock().listarObligaciones(consulta(uid))) expect(ObligacionSiiSchema.safeParse(o).success).toBe(true);
    }
  });

  it("perfil pyme cubre DTE 33/34/39/41/52/56/61/110, BHE recibida, BTE emitida e invoice extranjera", async () => {
    const docs = await mock().listarDocumentos(consulta("seed-rodrigo", "2025-01-01", "2026-11-30"));
    const claves = new Set(docs.map((d) => (d.tipo.clase === "dte" ? `dte-${d.tipo.codigo}-${d.direccion}` : d.tipo.clase === "honorarios" ? `${d.tipo.codigo}-${d.direccion}` : `ext-${d.direccion}`)));
    for (const c of ["dte-33-emitido", "dte-33-recibido", "dte-34-recibido", "dte-39-emitido", "dte-41-emitido", "dte-52-emitido", "dte-56-emitido", "dte-61-emitido", "dte-110-emitido", "BHE-recibido", "BTE-emitido", "ext-recibido"]) {
      expect(claves, c).toContain(c);
    }
  });

  it("perfil freelancer emite BHE y puede recibir BTE", async () => {
    const docs = await mock().listarDocumentos(consulta("seed-diego", "2025-01-01", "2026-11-30"));
    expect(docs.some((d) => d.tipo.clase === "honorarios" && d.tipo.codigo === "BHE" && d.direccion === "emitido")).toBe(true);
    expect(docs.some((d) => d.tipo.clase === "honorarios" && d.tipo.codigo === "BTE" && d.direccion === "recibido")).toBe(true);
  });

  it("la invoice extranjera trae USD, tipo de cambio con fecha y fuente, conversión entera y aviso de IVA digital", async () => {
    const docs = await mock().listarDocumentos(consulta("seed-paula"));
    const inv = docs.filter((d) => d.tipo.clase === "invoice_extranjera");
    expect(inv.length).toBeGreaterThan(0);
    for (const d of inv) {
      expect(d.moneda).toBe("USD");
      expect(d.tipoCambio?.fecha).toBe(d.fechaEmision);
      expect(d.tipoCambio?.fuente).toMatch(/Banco Central/);
      const centavos = Math.round(Number(d.tipoCambio?.valor) * 100);
      expect(d.total).toBe(minorAClp(d.montoMonedaOriginalMinor as number, centavos));
      expect(avisosDocumento(d)).toEqual([AVISO_IVA_DIGITAL]);
      expect(AVISO_IVA_DIGITAL).toMatch(/a revisar con el contador/);
    }
  });

  it("filtra por dirección y rango, y no inventa documentos del futuro", async () => {
    const emitidos = await mock().listarDocumentos({ ...consulta("seed-rodrigo", "2026-11-01", "2027-02-28"), direccion: "emitido" });
    expect(emitidos.every((d) => d.direccion === "emitido")).toBe(true);
    expect(emitidos.every((d) => d.fechaEmision >= "2026-11-01" && d.fechaEmision <= HOY)).toBe(true);
  });

  it("obligaciones con vencimiento de la tabla (vencimientoF29), fuente y estado según hoy", async () => {
    const obls = await mock().listarObligaciones(consulta("seed-rodrigo", "2026-06-01", "2026-11-30"));
    const f29 = obls.filter((o) => o.tipo === "F29");
    expect(f29).toHaveLength(6);
    for (const o of obls) {
      if (o.tipo !== "giro") expect(o.vencimiento).toBe(vencimientoF29(o.periodo as string, true));
      expect(o.fuente).toMatch(/sii\.cl/);
      if (o.vencimiento >= HOY) expect(o.estado).toBe("pendiente");
      else expect(["pagada", "vencida"]).toContain(o.estado);
    }
  });

  it("freelancer: PPM por boletas sin retención", async () => {
    const obls = await mock().listarObligaciones(consulta("seed-diego"));
    expect(obls.length).toBeGreaterThan(0);
    expect(obls.every((o) => o.tipo === "ppm")).toBe(true);
  });

  it("simula latencia con el temporizador inyectado", async () => {
    const esperar = vi.fn(async () => {});
    await new MockSiiAdapter({ latenciaMs: 250, hoy: HOY, esperar }).listarDocumentos(consulta("x"));
    expect(esperar).toHaveBeenCalledWith(250);
  });

  it.each(["timeout", "mantencion", "formato_invalido"] as const)("simula el error %s sin datos del contribuyente", async (codigo) => {
    const m = mock({ error: codigo });
    await expect(m.listarDocumentos(consulta("seed-rodrigo"))).rejects.toBeInstanceOf(SiiNoDisponibleError);
    await expect(m.listarObligaciones(consulta("seed-rodrigo"))).rejects.toMatchObject({ codigo, message: `SII no disponible: ${codigo}` });
  });

  it("rechaza consultas inválidas y acota rangos enormes", async () => {
    await expect(mock().listarDocumentos({ uid: "", desde: "2026-01-01", hasta: "2026-02-01", direccion: "todos" })).rejects.toThrow();
    expect(mesesEntre("2000-01-01", "2030-12-31")).toHaveLength(24);
    expect(mesesEntre("2026-11-15", "2027-01-02")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(mesesEntre("2026-12-01", "2026-01-01")).toEqual([]);
  });
});

describe("crearSiiConnector y ProveedorAdapter", () => {
  it("devuelve el mock por defecto", () => {
    expect(crearSiiConnector({}).nombre).toBe("mock");
    expect(crearSiiConnector({ KUADRAI_SII_ADAPTER: "cualquier-cosa" }).nombre).toBe("mock");
  });

  it("el proveedor es un esqueleto que falla con 'no configurado'", async () => {
    const c = crearSiiConnector({ KUADRAI_SII_ADAPTER: "proveedor" });
    expect(c).toBeInstanceOf(ProveedorAdapter);
    await expect(c.listarDocumentos(consulta("x"))).rejects.toBeInstanceOf(ProveedorNoConfiguradoError);
    await expect(c.listarObligaciones(consulta("x"))).rejects.toThrow(/no configurado/);
  });
});
