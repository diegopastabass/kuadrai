import type { Receipt } from "@kuadrai/shared";
import { clp, formatearClp } from "@kuadrai/shared";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { fechaLegible } from "@/lib/data/honorarios/reglas";
import type { EstadoCobroBoleta } from "@/lib/data/honorarios/cobro-boleta-servidor";
import { BotonCruzar } from "./boton-cruzar";
import { CobrarBoleta } from "./cobrar-boleta";

const CRUCE: Record<NonNullable<Receipt["cruce"]>["estado"] | "pendiente", { label: string; color: "gray" | "green" | "red" | "yellow" }> = {
  pendiente: { label: "• Sin cruzar", color: "gray" },
  calza: { label: "✓ Calza con lo confirmado", color: "green" },
  no_calza: { label: "✕ No calza", color: "red" },
  sin_acuerdo: { label: "? Sin acuerdo", color: "yellow" },
};

/**
 * Boletas del acuerdo (y las que aún no tienen acuerdo) con su cruce contra lo
 * confirmado: cada diferencia con el monto exacto.
 */
export function BoletasAcuerdo({
  agreementId,
  boletas,
  requiereBte,
  cobros = {},
}: {
  agreementId: string;
  boletas: Receipt[];
  requiereBte: boolean;
  /** receiptId → si se puede cobrar o qué cobro tiene (solo boletas del acuerdo). */
  cobros?: Record<string, EstadoCobroBoleta>;
}) {
  return (
    <Stack as="section" gap={3} aria-labelledby="titulo-boletas">
      <Stack gap={1}>
        <Heading level={2} id="titulo-boletas">
          Boletas y cruce
        </Heading>
        <Text type="supporting">
          Cruzamos la boleta con los días que tu cliente confirmó: cantidad, monto, período y retención del año. Si calza, la cobras desde aquí.
          {requiereBte ? " Este acuerdo requiere BTE: la emite y la retiene tu cliente." : ""}
        </Text>
      </Stack>
      {boletas.length === 0 ? (
        <Text color="secondary">Aún no hay boletas para este acuerdo.</Text>
      ) : (
        <List hasDividers density="compact">
          {boletas.map((b) => {
            const e = CRUCE[b.cruce?.estado ?? "pendiente"];
            const vincular = b.agreementId !== agreementId;
            return (
              <ListItem
                key={b.id}
                align="first-line"
                label={
                  <Text hasTabularNumbers className="k-num">
                    {b.tipo} folio {b.folio} · {fechaLegible(b.fechaEmision)}
                  </Text>
                }
                description={
                  <Stack gap={1}>
                    <Text type="supporting" hasTabularNumbers className="k-num">
                      Bruto {formatearClp(clp(b.bruto))} · {b.conRetencion ? `retención ${formatearClp(clp(b.retencion))} · líquido ${formatearClp(clp(b.liquido))}` : "sin retención"}
                      {b.periodo ? ` · ${fechaLegible(b.periodo.desde)} al ${fechaLegible(b.periodo.hasta)}` : ""}
                    </Text>
                    <Stack direction="horizontal" hAlign="start" gap={1} wrap="wrap">
                      <Token size="sm" color={e.color} label={e.label} />
                      {vincular ? <Token size="sm" color="gray" label="Sin vincular" /> : null}
                    </Stack>
                    {b.cruce && b.cruce.diferencias.length > 0 ? (
                      <List density="compact" aria-label={`Diferencias de la boleta folio ${b.folio}`}>
                        {b.cruce.diferencias.map((d) => (
                          <ListItem key={d} label={<Text type="supporting">{d}</Text>} />
                        ))}
                      </List>
                    ) : null}
                    {!vincular && cobros[b.id] ? <CobrarBoleta agreementId={agreementId} receiptId={b.id} folio={b.folio} estado={cobros[b.id]!} /> : null}
                  </Stack>
                }
                endContent={<BotonCruzar receiptId={b.id} folio={b.folio} vincular={vincular} />}
              />
            );
          })}
        </List>
      )}
    </Stack>
  );
}
