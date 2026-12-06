import { Icon } from "@astryxdesign/core/Icon";
import { Token } from "@astryxdesign/core/Token";
import type { NivelVista } from "@/lib/data/conciliacion/esquemas";
import { ETIQUETA_ESTADO_CUADRE, type EstadoCuadre } from "@/lib/data/cuadre/tipos";

/** Estados siempre con etiqueta e ícono (nunca solo por color). */
const ESTILO_ESTADO: Record<EstadoCuadre, { color: "green" | "yellow" | "orange" | "gray"; icono: "success" | "clock" | "warning" | "eyeSlash" }> = {
  cuadrado: { color: "green", icono: "success" },
  por_revisar: { color: "yellow", icono: "clock" },
  sin_calzar: { color: "orange", icono: "warning" },
  ignorado: { color: "gray", icono: "eyeSlash" },
};

export function TokenEstado({ estado, size = "sm" }: { estado: EstadoCuadre; size?: "sm" | "md" }) {
  const e = ESTILO_ESTADO[estado];
  return <Token label={estado === "cuadrado" ? `✓ ${ETIQUETA_ESTADO_CUADRE[estado]}` : ETIQUETA_ESTADO_CUADRE[estado]} color={e.color} size={size} icon={estado === "cuadrado" ? undefined : <Icon icon={e.icono} />} />;
}

export const COLOR_NIVEL: Record<NivelVista, "green" | "yellow" | "orange"> = { auto: "green", propuesta: "yellow", revision: "orange" };

export function TokenConfianza({ confianza, nivel, etiqueta }: { confianza: number; nivel: NivelVista; etiqueta: string }) {
  return <Token label={`${confianza} % · ${etiqueta}`} color={COLOR_NIVEL[nivel]} size="sm" icon={<Icon icon={nivel === "auto" ? "checkDouble" : nivel === "propuesta" ? "check" : "search"} />} />;
}
