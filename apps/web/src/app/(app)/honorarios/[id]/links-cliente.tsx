import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { ConfirmacionVisible } from "@/lib/data/confirmaciones/consultas";

const fechaHora = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function etiqueta(c: ConfirmacionVisible): { label: string; color: "gray" | "blue" | "green" | "red" | "yellow" } {
  if (c.estadoLink === "vigente") return { label: "→ Esperando respuesta", color: "blue" };
  if (c.estadoLink === "expirado") return { label: "⏱ Vencido o reemplazado", color: "gray" };
  if (c.decision === "objetado") return { label: "✕ Objetado", color: "red" };
  const parcial = c.entryIdsConfirmados.length < c.entryIds.length;
  return parcial ? { label: "◐ Confirmado en parte", color: "yellow" } : { label: "✓ Confirmado", color: "green" };
}

/**
 * Links enviados al cliente y su respuesta. El comentario del cliente es texto
 * de un tercero: se muestra como texto plano (dato, no instrucción).
 */
export function LinksCliente({ confirmaciones }: { confirmaciones: ConfirmacionVisible[] }) {
  if (confirmaciones.length === 0) return null;
  return (
    <Stack as="section" gap={3} aria-labelledby="titulo-links">
      <Heading level={2} id="titulo-links">
        Respuestas de tu cliente
      </Heading>
      <List hasDividers density="compact">
        {confirmaciones.map((c) => {
          const e = etiqueta(c);
          const detalle =
            c.usadoEn !== undefined
              ? `Respondió el ${fechaHora.format(c.usadoEn)} · confirmó ${c.entryIdsConfirmados.length} de ${c.entryIds.length}`
              : `Enviado el ${fechaHora.format(c.creadoEn)} · ${c.entryIds.length} ${c.entryIds.length === 1 ? "registro" : "registros"} · vence el ${fechaHora.format(c.expiraEn)}`;
          return (
            <ListItem
              key={c.id}
              align="first-line"
              label={<Token size="sm" color={e.color} label={e.label} />}
              description={
                <Stack gap={2}>
                  <Text type="supporting" hasTabularNumbers>
                    {detalle}
                  </Text>
                  {c.comentario ? (
                    <Card variant="muted" padding={2}>
                      <Stack gap={1}>
                        <Text type="label">Comentario del cliente</Text>
                        <Text>{c.comentario}</Text>
                      </Stack>
                    </Card>
                  ) : null}
                </Stack>
              }
            />
          );
        })}
      </List>
    </Stack>
  );
}
