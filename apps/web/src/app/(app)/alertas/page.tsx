import type { Metadata } from "next";
import { Fragment, Suspense } from "react";
import { clp, formatearClp, type Alert } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { listarAlertas, RUTA_ALERTAS } from "@/lib/data/alertas/consultas";
import { ETIQUETAS_ESTADO_ALERTA, explicarEvidencia } from "@/lib/data/alertas/esquemas";
import { BotonAnalizar } from "./boton-analizar";
import { GuiaBloqueo } from "./guia-bloqueo";
import { DetalleAlerta, type AlertaVista } from "./detalle-alerta";

export const metadata: Metadata = { title: "Alertas" };

export default function AlertasPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Alertas</Heading>
          <Text color="secondary">
            Revisamos tus cargos y te avisamos si una compra se sale mucho de lo que sueles gastar. kuadrAI no mueve ni
            retiene tu plata: solo pone en pausa a tus agentes hasta que nos confirmes.
          </Text>
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando tus alertas…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

function fechaCorta(fecha: string): string {
  const [a, m, d] = fecha.split("-");
  return `${d}-${m}-${a}`;
}

function vista(a: Alert): AlertaVista {
  return {
    id: a.id,
    estado: a.estado,
    estadoEtiqueta: ETIQUETAS_ESTADO_ALERTA[a.estado],
    severidad: a.severidad,
    resumen: a.resumen,
    monto: a.evidencia ? formatearClp(clp(a.evidencia.monto)) : null,
    fecha: a.evidencia ? fechaCorta(a.evidencia.fecha) : null,
    explicacion: a.evidencia ? explicarEvidencia(a.evidencia) : [],
    retencionActiva: a.retencion.activa,
  };
}

async function Contenido() {
  const { uid } = await requerirSesion(RUTA_ALERTAS);
  const alertas = await listarAlertas(uid);
  const retencionActiva = alertas.some((a) => a.retencion.activa);
  const hayNoReconocidas = alertas.some((a) => a.estado === "no_reconocida");

  return (
    <Stack gap={6}>
      {retencionActiva ? (
        <Banner
          status="warning"
          title="Retención activa: tus agentes no pueden preparar pagos mientras no confirmes."
          description="Tus mandatos quedaron en pausa y no preparamos pagos ni cobros automáticos. Tu plata sigue en tu banco: kuadrAI no la toca."
        />
      ) : null}

      <Card padding={6}>
        <Stack gap={3} hAlign="start">
          <Heading level={2}>Revisar mis cargos</Heading>
          <Text>
            Comparamos cada cargo del último mes con tu gasto mensual típico (la mediana de tus meses anteriores). Si
            tienes menos de 3 meses de historia, no marcamos nada.
          </Text>
          <BotonAnalizar />
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Tus alertas</Heading>
          {alertas.length === 0 ? (
            <EmptyState
              title="No tienes alertas"
              description="Cuando una compra se salga mucho de lo habitual, la verás acá para que nos confirmes si fuiste tú."
              headingLevel={3}
              isCompact
            />
          ) : (
            <Stack gap={4}>
              {alertas.map((a, i) => (
                <Fragment key={a.id}>
                  {i > 0 ? <Divider /> : null}
                  <DetalleAlerta alerta={vista(a)} />
                </Fragment>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>

      <Card padding={6}>
        <GuiaBloqueo destacada={hayNoReconocidas} />
      </Card>
    </Stack>
  );
}
