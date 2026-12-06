import type { Metadata } from "next";
import { Fragment, Suspense } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { revisarPago } from "@/lib/data/pagos/acciones";
import { listarPagosPreparados, type PagoVista } from "@/lib/data/pagos/consultas";
import { RUTA_PAGOS } from "@/lib/data/pagos/preparar";
import { BotonPagar } from "./boton-pagar";
import { BotonPreparar } from "./boton-preparar";

export const metadata: Metadata = { title: "Pagos" };

export default function PagosPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Pagos</Heading>
          <Text color="secondary">
            Los cobros que te mandan tus prestadores, revisados antes de pagar: días confirmados, boleta que calza, riesgo
            y tu mandato. Cuando todo está en orden, pagas tú en Payku.
          </Text>
        </Stack>
        <Banner
          status="info"
          title="kuadrAI prepara, tú pagas"
          description="No movemos tu plata ni pagamos por ti. El botón abre el link de cobro de Payku de tu prestador y pagas desde tu banco o tarjeta."
          collapsible={false}
        />
        <Suspense fallback={<Text color="secondary">Cargando tus pagos…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

type Marca = { icono: "success" | "error" | "clock"; color: "success" | "error" | "warning"; texto: string };

function marcas(v: PagoVista["verificaciones"]): Marca[] {
  const si = (ok: boolean, bien: string, no: string): Marca => (ok ? { icono: "success", color: "success", texto: bien } : { icono: "error", color: "error", texto: no });
  return [
    si(v.serviciosConfirmados, "Días confirmados", "Días sin confirmar"),
    si(v.documentoCalza, "Boleta calza", "Boleta no calza"),
    si(v.riesgoOk, "Riesgo OK", "Riesgo por revisar"),
    si(v.dentroDeMandato, "Dentro de tu mandato", "Fuera de mandato"),
    v.segundaAprobacion === "pendiente"
      ? { icono: "clock", color: "warning", texto: "Segunda aprobación pendiente" }
      : { icono: "success", color: "success", texto: v.segundaAprobacion === "aprobada" ? "Segunda aprobación lista" : "Sin segunda aprobación" },
  ];
}

function FilaPago({ pago }: { pago: PagoVista }) {
  const listo = pago.estado === "listo";
  return (
    <Stack gap={3}>
      <Stack direction="horizontal" gap={3} wrap="wrap" vAlign="center" hAlign="between">
        <Stack gap={1}>
          <Text weight="semibold">{pago.nombre}</Text>
          <Text type="large" className="k-num">
            {pago.montoClp}
          </Text>
        </Stack>
        <Badge
          variant="neutral"
          label={listo ? "Listo para pagar" : "Bloqueado"}
          icon={<Icon icon={listo ? "success" : "error"} color={listo ? "success" : "error"} />}
        />
      </Stack>
      <Stack direction="horizontal" gap={3} wrap="wrap">
        {marcas(pago.verificaciones).map((m) => (
          <Stack key={m.texto} direction="horizontal" gap={1} vAlign="center">
            <Icon icon={m.icono} color={m.color} size="sm" />
            <Text type="supporting">{m.texto}</Text>
          </Stack>
        ))}
        <Text type="supporting" color="secondary">
          Puntaje de riesgo <Text as="span" type="supporting" className="k-num">{pago.puntajeRiesgo}/100</Text>
        </Text>
      </Stack>
      {pago.motivosBloqueo.length > 0 ? (
        <Stack gap={1}>
          {pago.motivosBloqueo.map((m) => (
            <Text as="p" key={m}>
              {m}
            </Text>
          ))}
        </Stack>
      ) : null}
      {pago.aviso ? <Banner status="warning" title={pago.aviso} collapsible={false} /> : null}
      <Stack direction="horizontal" gap={2} wrap="wrap">
        {pago.urlPago ? <BotonPagar url={pago.urlPago} /> : null}
        <form action={revisarPago}>
          <input type="hidden" name="chargeId" value={pago.chargeId} />
          <Button type="submit" label="Revisar de nuevo" variant="ghost" size="sm" />
        </form>
      </Stack>
    </Stack>
  );
}

async function Contenido() {
  const { uid } = await requerirSesion(RUTA_PAGOS);
  const { pagos, sinRevisar, retencionActiva } = await listarPagosPreparados(uid);
  return (
    <Stack gap={6}>
      {retencionActiva ? (
        <Banner
          status="warning"
          title="Retención activa: no dejamos pagos listos mientras no respondas tu alerta"
          description="Revisa la alerta en Alertas. Tu plata sigue en tu banco: kuadrAI no la toca."
          collapsible={false}
        />
      ) : null}
      <Card padding={6}>
        <Stack gap={3} hAlign="start">
          <Heading level={2}>Revisar cobros recibidos</Heading>
          <Text>
            {sinRevisar > 0
              ? `Tienes ${sinRevisar === 1 ? "1 cobro nuevo" : `${sinRevisar} cobros nuevos`} de tus prestadores por revisar.`
              : "Revisamos cada cobro contra los días que confirmaste, la boleta, tus alertas y tus mandatos."}
          </Text>
          <BotonPreparar />
        </Stack>
      </Card>
      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Pagos por hacer</Heading>
          {pagos.length === 0 ? (
            <EmptyState
              title="No tienes pagos preparados"
              description="Cuando un prestador te mande un cobro desde kuadrAI, revísalo acá antes de pagar."
              headingLevel={3}
              isCompact
            />
          ) : (
            <Stack gap={4}>
              {pagos.map((p, i) => (
                <Fragment key={p.id}>
                  {i > 0 ? <Divider /> : null}
                  <FilaPago pago={p} />
                </Fragment>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
