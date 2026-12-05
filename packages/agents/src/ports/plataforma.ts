/**
 * Ports del núcleo de agentes hacia la plataforma (hexagonal). Las
 * implementaciones viven en apps/web o functions (Firestore, auditoría
 * encadenada); aquí solo hay contratos para que el núcleo no importe Firebase.
 */
export interface AuditoriaPort {
  /** Sin datos personales: ids y códigos. `motivo` ≤ 300 caracteres. */
  registrar(evento: {
    accion: string;
    resultado: "ok" | "rechazado" | "error" | "bloqueado";
    recurso: { coleccion: string; id: string };
    motivo?: string;
    mandateId?: string;
  }): Promise<void>;
}

export interface AprobacionesPort {
  /** Crea `approvals/{id}` y devuelve el id; la corrida queda en needs_approval. */
  solicitar(solicitud: { runId: string; tool: string; efecto: "write" | "external"; resumen: string; input: unknown }): Promise<string>;
  /** true si la aprobación existe, es de este usuario/corrida/tool y está aprobada y sin usar. */
  estaAprobada(aprobacionId: string, runId: string, tool: string): Promise<boolean>;
}
