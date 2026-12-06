import { formatearClp } from "@kuadrai/shared";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { formatearFecha } from "@/lib/data/documentos/vencimientos";
import { textoTasa, type BoletaResumen, type PagoBoleta, type QuienRetiene } from "@/lib/data/mis-cuentas/resumen";

const RETENCION: Record<QuienRetiene, { etiqueta: string; color: "green" | "orange" | "gray"; explicacion: (b: BoletaResumen) => string }> = {
  cliente: {
    etiqueta: "✓ Retuvo tu cliente",
    color: "green",
    explicacion: (b) => `Tu cliente paga ${formatearClp(b.retencion)} al SII por ti; a ti te transfiere ${formatearClp(b.aRecibir)}.`,
  },
  tu: {
    etiqueta: "● Te toca a ti",
    color: "orange",
    explicacion: (b) => `Tu cliente no retuvo: recibes ${formatearClp(b.aRecibir)} y pagas ${formatearClp(b.retencion)} como PPM en tu F29.`,
  },
  por_confirmar: {
    etiqueta: "? Por confirmar",
    color: "gray",
    explicacion: (b) => `No sabemos si tu cliente retuvo. Si no lo hizo, te toca pagar ${formatearClp(b.retencion)} en tu F29.`,
  },
};

const PAGO: Record<PagoBoleta, string> = {
  pagada: "Pagada",
  impaga: "Sin pagar",
  parcial: "Pago parcial",
  sin_dato: "Pago sin dato",
};

/** Boletas del año, una por fila, con quién paga la retención. */
export function BoletasDelAnio({ boletas, anio }: { boletas: BoletaResumen[]; anio: number }) {
  if (boletas.length === 0) {
    return <EmptyState title={`Sin boletas en ${anio}`} description="Cuando emitas o importes tus boletas de honorarios, las verás aquí." headingLevel={3} isCompact />;
  }
  return (
    <List hasDividers>
      {boletas.map((b) => {
        const r = RETENCION[b.quienRetiene];
        return (
          <ListItem
            key={b.clave}
            align="first-line"
            label={
              <Text weight="semibold">
                {b.cliente}
                {b.demo ? " · demostración" : ""}
              </Text>
            }
            description={
              <Stack gap={1}>
                <Text type="supporting" hasTabularNumbers className="k-num">
                  {`BHE folio ${b.folio} · ${formatearFecha(b.fechaEmision)} · retención ${textoTasa(b.tasaBp)} · ${PAGO[b.pago]}`}
                </Text>
                <Text type="supporting">{r.explicacion(b)}</Text>
                <Stack direction="horizontal" gap={2} wrap="wrap">
                  <Token label={r.etiqueta} color={r.color} size="sm" />
                </Stack>
              </Stack>
            }
            endContent={
              <Stack gap={0.5} hAlign="end">
                <Text weight="semibold" hasTabularNumbers className="k-num">
                  {formatearClp(b.bruto)}
                </Text>
                <Text type="supporting" color="secondary">
                  bruto
                </Text>
              </Stack>
            }
          />
        );
      })}
    </List>
  );
}
