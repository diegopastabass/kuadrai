import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { crearRegistro, ToolNoPermitidaError, type ContextoTool, type ToolDef } from "./registry";

const leer: ToolDef = {
  nombre: "buscar_documentos",
  descripcion: "Busca documentos",
  efecto: "read",
  agentes: ["sii", "orquestador"],
  entrada: z.object({ folio: z.string() }),
  salida: z.object({ total: z.number().int() }),
  ejecutar: async () => ({ total: 3 }),
};
const escribir: ToolDef = { ...leer, nombre: "crear_link_cobro", efecto: "external", agentes: ["cobro"], ejecutar: async () => ({ total: 1 }) };

function ctx(over: Partial<ContextoTool> = {}): ContextoTool {
  return {
    uid: "u1",
    runId: "r1",
    agente: "sii",
    auditoria: { registrar: vi.fn(async () => {}) },
    aprobaciones: { solicitar: vi.fn(async () => "ap1"), estaAprobada: vi.fn(async () => false) },
    ...over,
  };
}

describe("tool registry", () => {
  it("rechaza nombres que muevan plata", () => {
    for (const n of ["pagar", "ejecutar_pago", "transferir_fondos", "crear_payout", "anular_cobro", "usar_wallet"])
      expect(() => crearRegistro([{ ...leer, nombre: n }])).toThrow(/prohibida/);
    expect(() => crearRegistro([{ ...leer, nombre: "preparar_pago" }])).not.toThrow();
  });
  it("ejecuta read solo para agentes permitidos y audita", async () => {
    const r = crearRegistro([leer]);
    const c = ctx();
    await expect(r.invocar("buscar_documentos", { folio: "1" }, c)).resolves.toEqual({ estado: "ok", salida: { total: 3 } });
    await expect(r.invocar("buscar_documentos", { folio: "1" }, ctx({ agente: "pagos" }))).rejects.toBeInstanceOf(ToolNoPermitidaError);
    await expect(r.invocar("no_existe", {}, c)).rejects.toThrow(/inexistente/);
    await expect(r.invocar("buscar_documentos", { folio: 1 }, c)).rejects.toThrow(/entrada/);
    expect(c.auditoria.registrar).toHaveBeenCalledTimes(3);
  });
  it("write/external pide aprobación y solo ejecuta con una aprobación válida", async () => {
    const r = crearRegistro([escribir]);
    const sin = ctx({ agente: "cobro" });
    await expect(r.invocar("crear_link_cobro", { folio: "1" }, sin)).resolves.toEqual({ estado: "requiere_aprobacion", aprobacionId: "ap1" });
    const falsa = ctx({ agente: "cobro", aprobacionId: "inventada" });
    await expect(r.invocar("crear_link_cobro", { folio: "1" }, falsa)).resolves.toMatchObject({ estado: "requiere_aprobacion" });
    const con = ctx({ agente: "cobro", aprobacionId: "ap1", aprobaciones: { solicitar: vi.fn(), estaAprobada: vi.fn(async () => true) } });
    await expect(r.invocar("crear_link_cobro", { folio: "1" }, con)).resolves.toEqual({ estado: "ok", salida: { total: 1 } });
  });
  it("salida inválida o excepción no filtran detalles", async () => {
    const mala: ToolDef = { ...leer, nombre: "tool_mala", ejecutar: async () => ({ total: "x" }) };
    const rota: ToolDef = { ...leer, nombre: "tool_rota", ejecutar: async () => { throw new Error("secreto interno"); } };
    const r = crearRegistro([mala, rota]);
    await expect(r.invocar("tool_mala", { folio: "1" }, ctx())).rejects.toThrow(/salida/);
    await expect(r.invocar("tool_rota", { folio: "1" }, ctx())).rejects.toThrow("La tool tool_rota falló");
  });
});
