import { Badge } from "@astryxdesign/core/Badge";
import { Icon } from "@astryxdesign/core/Icon";
import type { Charge } from "@kuadrai/shared";

export type EstadoCobro = Charge["estado"];

type IconoEstado = "success" | "checkDouble" | "clock" | "error" | "info" | "close";
type ColorEstado = "success" | "accent" | "warning" | "error" | "secondary";

/**
 * Etiqueta, ícono y color de cada estado de cobro. El estado nunca se comunica
 * solo por color: siempre va la palabra y un ícono (skill marca-kuadrai).
 * `conciliado` usa el aqua porque es el "match" de la marca.
 */
const ESTADOS: Record<EstadoCobro, { etiqueta: string; icono: IconoEstado; color: ColorEstado }> = {
  borrador: { etiqueta: "Borrador", icono: "info", color: "secondary" },
  enviado: { etiqueta: "Enviado", icono: "clock", color: "secondary" },
  pendiente: { etiqueta: "Pendiente", icono: "clock", color: "warning" },
  pagado: { etiqueta: "Pagado", icono: "success", color: "success" },
  rechazado: { etiqueta: "Rechazado", icono: "error", color: "error" },
  reembolsado: { etiqueta: "Reembolsado", icono: "info", color: "secondary" },
  conciliado: { etiqueta: "Conciliado", icono: "checkDouble", color: "accent" },
  anulado: { etiqueta: "Anulado", icono: "close", color: "secondary" },
};

export interface EstadoCobroBadgeProps {
  estado: EstadoCobro;
}

/**
 * Badge de estado de cobro. Usa la variante `neutral` de Astryx (texto `text-primary`
 * sobre un velo del fondo, sobre 8:1) en vez de las sólidas `success`/`warning`/`info`,
 * que en modo claro quedan bajo 4,5:1 con los colores Gruvbox. El color del estado va
 * en el ícono, que acompaña a la etiqueta.
 */
export function EstadoCobroBadge({ estado }: EstadoCobroBadgeProps) {
  const { etiqueta, icono, color } = ESTADOS[estado];
  return <Badge variant="neutral" label={etiqueta} icon={<Icon icon={icono} color={color} />} />;
}
