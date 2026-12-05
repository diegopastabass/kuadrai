import type { ServiceEntry } from "@kuadrai/shared";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { fechaLegible, formatearCantidad } from "@/lib/data/honorarios/reglas";
import { ESTADO_REGISTRO, fechaCorta } from "../_componentes/formato";
import { BotonEliminar } from "./boton-eliminar";

type Unidad = "dia" | "hora" | "proyecto";

/**
 * Cinta de servicios (prototipo §4): primero una tira compacta con cada día y su
 * estado, luego el detalle con lo que se puede eliminar (solo lo "registrado").
 */
export function CintaRegistros({ agreementId, unidad, registros }: { agreementId: string; unidad: Unidad; registros: ServiceEntry[] }) {
  if (registros.length === 0) {
    return <EmptyState title="Aún no registras nada" description="Elige el día y toca el botón: queda en la cinta al tiro." headingLevel={2} isCompact />;
  }
  const recientes = [...registros].reverse();
  return (
    <Stack as="section" gap={3} aria-labelledby="titulo-cinta">
      <Heading level={2} id="titulo-cinta">
        Cinta de servicios
      </Heading>
      <Text type="supporting">Registrado → enviado → confirmado por tu cliente. Sin confirmación no se boletea.</Text>
      <Stack direction="horizontal" gap={1} wrap="wrap" role="group" aria-label="Días registrados">
        {registros.map((r) => {
          const e = ESTADO_REGISTRO[r.estado];
          return (
            <Token
              key={r.id}
              size="sm"
              color={e.color}
              label={`${e.marca} ${fechaCorta(r.fecha)}${r.cantidad === 0.5 && unidad === "dia" ? " ½" : ""}`}
              description={`${fechaLegible(r.fecha)}: ${e.etiqueta}`}
            />
          );
        })}
      </Stack>
      <List hasDividers density="compact">
        {recientes.map((r) => {
          const e = ESTADO_REGISTRO[r.estado];
          const detalle = [formatearCantidad(unidad, r.cantidad), r.hito, r.nota].filter(Boolean).join(" · ");
          return (
            <ListItem
              key={r.id}
              align="first-line"
              label={<Text hasTabularNumbers>{fechaLegible(r.fecha)}</Text>}
              description={
                <Stack gap={1}>
                  <Text type="supporting">{detalle}</Text>
                  <Stack direction="horizontal" hAlign="start">
                    <Token size="sm" color={e.color} label={`${e.marca} ${e.etiqueta}`} />
                  </Stack>
                </Stack>
              }
              endContent={r.estado === "registrado" ? <BotonEliminar agreementId={agreementId} entryId={r.id} fecha={r.fecha} /> : null}
            />
          );
        })}
      </List>
    </Stack>
  );
}
