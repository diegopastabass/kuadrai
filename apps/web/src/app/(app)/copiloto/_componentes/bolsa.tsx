import { clp, formatearClp, type SavingsGoal } from "@kuadrai/shared";
import { Card } from "@astryxdesign/core/Card";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TEXTO_NO_MUEVE_PLATA, type CalculoBolsa } from "@/lib/data/copiloto/bolsa";
import { formatearFecha } from "@/lib/data/documentos/vencimientos";
import { nombreMes } from "@/lib/data/mis-cuentas/resumen";
import { BotonBolsa } from "./boton-bolsa";

/** Bolsa de impuestos: cuánto apartar para el PPM y la meta guardada en `savingsGoals`. */
export function Bolsa({ bolsa, guardada }: { bolsa: CalculoBolsa; guardada: SavingsGoal | null }) {
  const desactualizada = guardada !== null && guardada.meta !== bolsa.meta;
  return (
    <Card padding={4}>
      <Stack gap={4}>
        <Stack gap={1}>
          <Text type="supporting">Deberías tener apartado hoy</Text>
          <Text size="3xl" weight="bold" hasTabularNumbers className="k-num">
            {formatearClp(bolsa.meta)}
          </Text>
          <Text type="supporting" color="secondary">
            {bolsa.meta > 0
              ? "Es el PPM de tus boletas sin retención que todavía no vence en el F29."
              : "No tienes PPM pendiente: tus clientes retuvieron o el F29 ya venció."}
          </Text>
        </Stack>

        {bolsa.pendientes.length > 0 ? (
          <List hasDividers density="compact">
            {bolsa.pendientes.map((p) => (
              <ListItem
                key={p.periodo}
                label={<Text>{`PPM de ${nombreMes(p.periodo)}`}</Text>}
                description={<Text type="supporting" color="secondary" hasTabularNumbers className="k-num">{`F29 hasta el ${formatearFecha(p.vence)} (por internet)`}</Text>}
                endContent={
                  <Text weight="semibold" hasTabularNumbers className="k-num">
                    {formatearClp(p.monto)}
                  </Text>
                }
              />
            ))}
          </List>
        ) : null}

        <Stack gap={1}>
          <Text type="supporting">
            {guardada
              ? `Tu meta guardada: ${formatearClp(clp(guardada.meta))}${desactualizada ? " (desactualizada: actualízala)" : " (al día)"}. Llevas marcado como apartado ${formatearClp(clp(guardada.acumulado))}.`
              : "Todavía no guardas esta meta."}
          </Text>
          {bolsa.ppmDelAnio > 0 ? <Text type="supporting" color="secondary">{`PPM de todo ${bolsa.anio}: ${formatearClp(bolsa.ppmDelAnio)} (parte ya pudiste pagarlo).`}</Text> : null}
          {bolsa.porConfirmarDelAnio > 0 ? (
            <Text type="supporting" color="secondary">{`Además, ${formatearClp(bolsa.porConfirmarDelAnio)} de boletas sin dato de quién retiene: revísalas en sii.cl y, por si acaso, apártalo.`}</Text>
          ) : null}
        </Stack>

        <BotonBolsa existe={guardada !== null} />

        <Text type="supporting">{TEXTO_NO_MUEVE_PLATA}</Text>
        <Text type="supporting" color="secondary">{`${bolsa.formula} Fuente: ${bolsa.fuente}.`}</Text>
      </Stack>
    </Card>
  );
}
