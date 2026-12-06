import { formatearClp } from "@kuadrai/shared";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { diasHasta, formatearFecha } from "@/lib/data/documentos/vencimientos";
import type { PasoSiguiente, UrgenciaPaso } from "@/lib/data/mis-cuentas/resumen";

type ColorToken = "red" | "orange" | "gray" | "green" | "default";

/** Estado siempre con símbolo + texto (nunca solo color). */
const ESTADO: Record<UrgenciaPaso, { etiqueta: string; color: ColorToken }> = {
  vencida: { etiqueta: "! Vencido", color: "red" },
  proxima: { etiqueta: "● Pronto", color: "orange" },
  futura: { etiqueta: "Más adelante", color: "gray" },
  pagada: { etiqueta: "✓ Listo", color: "green" },
  info: { etiqueta: "Para saber", color: "default" },
};

function cuando(fecha: string, hoy: string): string {
  const dias = diasHasta(hoy, fecha);
  const f = formatearFecha(fecha);
  if (dias < 0) return `Venció el ${f}`;
  if (dias === 0) return `Hoy, ${f}`;
  if (dias === 1) return `Mañana, ${f}`;
  return `${f} (en ${dias} días)`;
}

/** Próximos pasos: qué hacer y cuándo, de lo más urgente a lo que no tiene fecha. */
export function LoQueViene({ pasos, hoy }: { pasos: PasoSiguiente[]; hoy: string }) {
  if (pasos.length === 0) {
    return <EmptyState title="Nada pendiente por ahora" description="Cuando tengas boletas o vencimientos, te diremos qué hacer y cuándo." headingLevel={3} isCompact />;
  }
  return (
    <List hasDividers>
      {pasos.map((p) => {
        const estado = ESTADO[p.urgencia];
        return (
          <ListItem
            key={p.id}
            align="first-line"
            label={
              <Text as="h3" weight="semibold">
                {p.titulo}
              </Text>
            }
            description={
              <Stack gap={1}>
                <Text type="supporting">{p.detalle}</Text>
                {p.fecha ? (
                  <Text type="supporting" color="secondary" hasTabularNumbers className="k-num">
                    {cuando(p.fecha, hoy)}
                  </Text>
                ) : null}
              </Stack>
            }
            startContent={<Token label={estado.etiqueta} color={estado.color} size="sm" />}
            endContent={
              p.monto !== undefined ? (
                <Text weight="semibold" hasTabularNumbers className="k-num">
                  {p.etiquetaMonto ? `${p.etiquetaMonto}: ${formatearClp(p.monto)}` : formatearClp(p.monto)}
                </Text>
              ) : undefined
            }
          />
        );
      })}
    </List>
  );
}
