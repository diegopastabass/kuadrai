/**
 * Núcleo de agentes de kuadrAI. Regla de dependencias: este paquete NO importa
 * Next.js ni Firebase; solo habla con el mundo a través de sus ports.
 */
export * from "./ports/llm";
export * from "./ports/plataforma";
export * from "./tools/registry";
export * from "./mandatos/verificar";
export * from "./riesgo/compras-sospechosas";
export * from "./cobro";
export * from "./conciliacion/motor";
export * from "./pagos";
export * from "./honorarios/cruce";
export * from "./explicador";
