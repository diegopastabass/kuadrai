import type { Metadata } from "next";
import { Fragment, Suspense } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { listarConciliaciones, type ConciliacionConMovimientos } from "@/lib/data/conciliacion/consultas";
import { ETIQUETA_ESTADO, ETIQUETA_NIVEL, ETIQUETA_TIPO_OBJETIVO, nivelVista, RUTA_CONCILIACION } from "@/lib/data/conciliacion/esquemas";
import { BotonBuscar } from "./boton-buscar";
import { DetalleConciliacion, type ConciliacionVista } from "./detalle-conciliacion";

export const metadata: Metadata = { title: "Conciliación" };

export default function ConciliacionPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Conciliación</Heading>
          <Text color="secondary">
            Cruzamos los movimientos de tu cartola con tus cobros, facturas y boletas, y te explicamos cada coincidencia. Si
            calza casi con certeza (95 % o más) la cuadramos sola; si no, te preguntamos.
          </Text>
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando tus conciliaciones…</Text>}>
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

function vista({ conciliacion: c, movimientos, cobroConLinkActivo }: ConciliacionConMovimientos): ConciliacionVista {
  const nivel = nivelVista(c.confianza);
  return {
    id: c.id,
    estado: c.estado,
    estadoEtiqueta: ETIQUETA_ESTADO[c.estado],
    confianza: c.confianza,
    nivel,
    nivelEtiqueta: ETIQUETA_NIVEL[nivel],
    justificacion: c.justificacion,
    cobroConLinkActivo,
    movimientos: movimientos.map((m) => ({
      id: m.id,
      fecha: fechaCorta(m.fecha),
      monto: formatearClp(clp(Math.abs(m.monto))),
      tipo: m.monto > 0 ? "Abono" : "Cargo",
      glosa: m.glosaEnmascarada,
    })),
    objetivos: c.objetivos.map((o) => ({ clave: `${o.tipo}:${o.id}`, tipo: ETIQUETA_TIPO_OBJETIVO[o.tipo], monto: formatearClp(clp(o.montoAplicado)) })),
  };
}

async function Contenido() {
  const { uid } = await requerirSesion(RUTA_CONCILIACION);
  const lista = (await listarConciliaciones(uid)).map(vista);
  const pendientes = lista.filter((c) => c.estado === "propuesto");
  const revisadas = lista.filter((c) => c.estado !== "propuesto");

  return (
    <Stack gap={6}>
      <Card padding={6}>
        <Stack gap={3} hAlign="start">
          <Heading level={2}>Buscar coincidencias</Heading>
          <Text>
            Revisamos tus movimientos sin conciliar: referencia del cobro en la glosa, monto, fecha, RUT de origen y las
            reglas que nos enseñaste. Nunca marcamos un cobro como pagado por la cartola: eso lo confirma Payku.
          </Text>
          <BotonBuscar />
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Por revisar</Heading>
          {pendientes.length === 0 ? (
            <EmptyState
              title="Nada por revisar"
              description="Cuando encontremos coincidencias que necesiten tu confirmación, las verás acá."
              headingLevel={3}
              isCompact
            />
          ) : (
            <Stack gap={4}>
              {pendientes.map((c, i) => (
                <Fragment key={c.id}>
                  {i > 0 ? <Divider /> : null}
                  <DetalleConciliacion conciliacion={c} />
                </Fragment>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>

      {revisadas.length > 0 ? (
        <Card padding={6}>
          <Stack gap={4}>
            <Heading level={2}>Revisadas</Heading>
            <Stack gap={4}>
              {revisadas.map((c, i) => (
                <Fragment key={c.id}>
                  {i > 0 ? <Divider /> : null}
                  <DetalleConciliacion conciliacion={c} />
                </Fragment>
              ))}
            </Stack>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  );
}
