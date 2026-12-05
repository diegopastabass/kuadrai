import type { z } from "zod";
import type { AprobacionesPort, AuditoriaPort } from "../ports/plataforma";

/**
 * Registro tipado de tools (design.md T-2.2, §6.5 del prompt).
 * - Cada tool declara entrada/salida Zod, efecto y qué agentes pueden usarla.
 * - `read` se ejecuta; `write` y `external` exigen aprobación humana previa.
 * - Nombres de tools que muevan plata están PROHIBIDOS (regla de dinero 1):
 *   kuadrAI prepara, la persona paga.
 * - Toda invocación (ok, rechazada o bloqueada) va a la auditoría.
 */
export const AGENTES = [
  "orquestador",
  "sii",
  "conciliacion",
  "honorarios",
  "copiloto",
  "cobro",
  "pagos",
  "riesgo",
  "cobranza",
  "negociador",
  "explicador",
] as const;
export type AgenteId = (typeof AGENTES)[number];

export type Efecto = "read" | "write" | "external";

export interface ContextoTool {
  uid: string;
  runId: string;
  agente: AgenteId;
  mandateId?: string;
  /** Id de una aprobación humana ya otorgada para esta tool en esta corrida. */
  aprobacionId?: string;
  auditoria: AuditoriaPort;
  aprobaciones: AprobacionesPort;
}

export interface ToolDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  nombre: string;
  descripcion: string;
  efecto: Efecto;
  agentes: readonly AgenteId[];
  entrada: I;
  salida: O;
  /** Resumen legible para la tarjeta de aprobación (sin PII). */
  resumir?: (input: z.infer<I>) => string;
  ejecutar: (input: z.infer<I>, ctx: ContextoTool) => Promise<z.infer<O>>;
}

/** Ninguna tool puede llamarse así (ni parecido): kuadrAI no ejecuta pagos. */
const NOMBRE_PROHIBIDO = /(^|_)(pagar|transferir|transferencia|ejecutar_pago|payout|wallet|escrow|anular|nullif|retirar|girar)(_|$)/;

export class ToolNoPermitidaError extends Error {
  constructor(readonly motivo: "inexistente" | "agente" | "entrada" | "salida") {
    super(`Tool no permitida: ${motivo}`);
    this.name = "ToolNoPermitidaError";
  }
}

export type ResultadoTool<T> =
  | { estado: "ok"; salida: T }
  | { estado: "requiere_aprobacion"; aprobacionId: string };

export interface Registro {
  nombres(): string[];
  /** Tools visibles para un agente (para armar el prompt / la definición de tools del LLM). */
  paraAgente(agente: AgenteId): ToolDef[];
  invocar(nombre: string, input: unknown, ctx: ContextoTool): Promise<ResultadoTool<unknown>>;
}

export function crearRegistro(tools: readonly ToolDef[]): Registro {
  const mapa = new Map<string, ToolDef>();
  for (const t of tools) {
    if (!/^[a-z][a-z0-9_]{2,48}$/.test(t.nombre)) throw new Error(`Nombre de tool inválido: ${t.nombre}`);
    if (NOMBRE_PROHIBIDO.test(t.nombre)) throw new Error(`Tool prohibida por la regla de dinero: ${t.nombre}`);
    if (mapa.has(t.nombre)) throw new Error(`Tool duplicada: ${t.nombre}`);
    if (t.agentes.length === 0) throw new Error(`Tool sin agentes: ${t.nombre}`);
    mapa.set(t.nombre, t);
  }

  const auditar = (ctx: ContextoTool, tool: string, resultado: "ok" | "rechazado" | "error" | "bloqueado", motivo?: string) =>
    ctx.auditoria.registrar({
      accion: `tool.${tool}`,
      resultado,
      recurso: { coleccion: "runs", id: ctx.runId },
      ...(motivo ? { motivo } : {}),
      ...(ctx.mandateId ? { mandateId: ctx.mandateId } : {}),
    });

  return {
    nombres: () => [...mapa.keys()],
    paraAgente: (agente) => [...mapa.values()].filter((t) => t.agentes.includes(agente)),
    async invocar(nombre, input, ctx) {
      const tool = mapa.get(nombre);
      if (!tool) {
        await auditar(ctx, "desconocida", "bloqueado", "inexistente");
        throw new ToolNoPermitidaError("inexistente");
      }
      if (!tool.agentes.includes(ctx.agente)) {
        await auditar(ctx, nombre, "bloqueado", `agente:${ctx.agente}`);
        throw new ToolNoPermitidaError("agente");
      }
      const entrada = tool.entrada.safeParse(input);
      if (!entrada.success) {
        await auditar(ctx, nombre, "rechazado", "entrada_invalida");
        throw new ToolNoPermitidaError("entrada");
      }
      if (tool.efecto !== "read") {
        const aprobada = ctx.aprobacionId ? await ctx.aprobaciones.estaAprobada(ctx.aprobacionId, ctx.runId, nombre) : false;
        if (!aprobada) {
          const aprobacionId = await ctx.aprobaciones.solicitar({
            runId: ctx.runId,
            tool: nombre,
            efecto: tool.efecto,
            resumen: tool.resumir?.(entrada.data) ?? tool.descripcion,
            input: entrada.data,
          });
          await auditar(ctx, nombre, "ok", "requiere_aprobacion");
          return { estado: "requiere_aprobacion", aprobacionId };
        }
      }
      try {
        const bruto = await tool.ejecutar(entrada.data, ctx);
        const salida = tool.salida.safeParse(bruto);
        if (!salida.success) {
          await auditar(ctx, nombre, "error", "salida_invalida");
          throw new ToolNoPermitidaError("salida");
        }
        await auditar(ctx, nombre, "ok");
        return { estado: "ok", salida: salida.data };
      } catch (e) {
        if (e instanceof ToolNoPermitidaError) throw e;
        await auditar(ctx, nombre, "error", "excepcion");
        throw new Error(`La tool ${nombre} falló`);
      }
    },
  };
}
