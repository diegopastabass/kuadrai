import type { ReactNode } from "react";
import { formatearClp, type Clp } from "@kuadrai/shared";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { textoTasa, type ResumenMisCuentas } from "@/lib/data/mis-cuentas/resumen";

/** Monto destacado: fuente de cifras (`.k-num`) y números tabulares. */
function Monto({ monto, grande = false }: { monto: Clp; grande?: boolean }) {
  return (
    <Text size={grande ? "3xl" : "base"} weight={grande ? "bold" : "semibold"} hasTabularNumbers className="k-num">
      {formatearClp(monto)}
    </Text>
  );
}

/** Fila "etiqueta … monto" dentro de una tarjeta. */
function Fila({ etiqueta, monto }: { etiqueta: string; monto: Clp }) {
  return (
    <Stack direction="horizontal" gap={2} hAlign="between" vAlign="center" wrap="wrap">
      <Text type="supporting">{etiqueta}</Text>
      <Monto monto={monto} />
    </Stack>
  );
}

function Tarjeta({ id, titulo, monto, bajada, children }: { id: string; titulo: string; monto: Clp; bajada: string; children: ReactNode }) {
  return (
    <Card padding={4}>
      <Stack as="article" gap={3} aria-labelledby={id}>
        <Stack gap={1}>
          <Heading level={3} id={id}>
            {titulo}
          </Heading>
          <Monto monto={monto} grande />
          <Text type="supporting" color="secondary">
            {bajada}
          </Text>
        </Stack>
        <Stack gap={2}>{children}</Stack>
      </Stack>
    </Card>
  );
}

/** Las tres cifras principales: "Ganaste", "Te retuvieron" y "Te deben". */
export function TarjetasPrincipales({ resumen }: { resumen: ResumenMisCuentas }) {
  const { delMes, delAnio, porCobrar, anio, tasaBpHoy } = resumen;
  return (
    <Grid columns={{ minWidth: 260, max: 3 }} gap={4}>
      <Tarjeta id="tarjeta-ganaste" titulo="Ganaste" monto={delMes.bruto} bajada="Este mes, en bruto (lo que dicen tus boletas antes de retenciones).">
        <Fila etiqueta={`En lo que va de ${anio}`} monto={delAnio.bruto} />
        <Fila etiqueta="Te queda líquido este mes" monto={delMes.liquido} />
        <Fila etiqueta={`Te queda líquido en ${anio}`} monto={delAnio.liquido} />
        <Text type="supporting" color="secondary">
          Líquido = bruto menos todas las retenciones, las pague tu cliente o tú.
        </Text>
      </Tarjeta>

      <Tarjeta
        id="tarjeta-retuvieron"
        titulo="Te retuvieron"
        monto={delMes.retenidoPorClientes}
        bajada={`Este mes. Tus clientes lo pagan al SII por ti, a cuenta de tus cotizaciones y tu impuesto anual (${textoTasa(tasaBpHoy)} en ${anio}).`}
      >
        <Fila etiqueta={`Tus clientes, en ${anio}`} monto={delAnio.retenidoPorClientes} />
        <Fila etiqueta="Te toca pagar a ti este mes" monto={delMes.aPagarPorTi} />
        <Fila etiqueta={`Te toca pagar a ti en ${anio}`} monto={delAnio.aPagarPorTi} />
        {delAnio.porConfirmar > 0 ? (
          <>
            <Fila etiqueta={`Por confirmar en ${anio}`} monto={delAnio.porConfirmar} />
            <Text type="supporting" color="secondary">
              De algunas boletas no sabemos si tu cliente retuvo. Revísalo en la boleta en sii.cl y, por si acaso, aparta ese monto.
            </Text>
          </>
        ) : null}
      </Tarjeta>

      <Tarjeta id="tarjeta-deben" titulo="Te deben" monto={porCobrar.total} bajada="Lo que todavía tienes que recibir, ya descontado lo que retiene tu cliente.">
        <Fila
          etiqueta={`Boletas sin pagar (${porCobrar.cantidadBoletasImpagas})`}
          monto={porCobrar.boletasImpagas}
        />
        <Fila
          etiqueta={`Trabajo confirmado sin boleta (${porCobrar.cantidadServiciosSinBoleta})`}
          monto={porCobrar.serviciosSinBoletaARecibir}
        />
        {porCobrar.cantidadServiciosSinBoleta > 0 ? (
          <Text type="supporting" color="secondary">
            {`Ese trabajo suma ${formatearClp(porCobrar.serviciosSinBoletaBruto)} en bruto; lo estimamos con la retención de hoy.`}
          </Text>
        ) : null}
        {porCobrar.hayPagosParciales ? (
          <Text type="supporting" color="secondary">
            Algunas boletas tienen un pago parcial: contamos la boleta completa, así que lo pendiente puede ser menos.
          </Text>
        ) : null}
      </Tarjeta>
    </Grid>
  );
}
