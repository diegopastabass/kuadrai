import type { Metadata } from "next";
import { Fragment, Suspense } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { fechaLegible } from "@/lib/data/honorarios/reglas";
import { hoySantiago, sumarDias } from "@/lib/data/finanzas-abiertas/vigencia";
import { listarMandatos, listarPrestadores, type MandatoVista } from "@/lib/data/mandatos/consultas";
import { ETIQUETAS_ESTADO_MANDATO, RUTA_MANDATOS, VIGENCIA_MAXIMA_DIAS } from "@/lib/data/mandatos/esquemas";
import { BotonRevocar } from "./boton-revocar";
import { FormularioMandato } from "./formulario-mandato";

export const metadata: Metadata = { title: "Mandatos" };

export default function MandatosPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Mandatos</Heading>
          <Text color="secondary">
            Un mandato es tu autorización por escrito: qué pagos puede dejar preparados kuadrAI, a quién, hasta cuánto y
            hasta cuándo. kuadrAI nunca paga por ti: tú confirmas y pagas cada uno en Payku.
          </Text>
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando tus mandatos…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

function EstadoMandato({ estado }: { estado: MandatoVista["mandato"]["estado"] }) {
  const e = ETIQUETAS_ESTADO_MANDATO[estado];
  return <Badge variant="neutral" label={e.etiqueta} icon={<Icon icon={e.icono} color={e.color} />} />;
}

function FilaMandato({ vista, hoy }: { vista: MandatoVista; hoy: string }) {
  const { mandato: m, firmaValida } = vista;
  const vencido = m.estado === "vigente" && m.vigenteHasta < hoy;
  return (
    <Stack gap={2}>
      <Stack direction="horizontal" gap={2} wrap="wrap" vAlign="center">
        <EstadoMandato estado={vencido ? "expirado" : m.estado} />
        {!firmaValida ? <Badge variant="neutral" label="Firma no válida" icon={<Icon icon="error" color="error" />} /> : null}
      </Stack>
      <Text>{m.textoLegible}</Text>
      <Stack direction="horizontal" gap={4} wrap="wrap">
        <Text type="supporting" color="secondary">
          Usado:{" "}
          <Text as="span" type="supporting" className="k-num">
            {formatearClp(clp(m.usadoTotal))}
          </Text>{" "}
          de{" "}
          <Text as="span" type="supporting" className="k-num">
            {formatearClp(clp(m.maxTotal))}
          </Text>
        </Text>
        <Text type="supporting" color="secondary">
          Vigente hasta <Text as="span" type="supporting" className="k-num">{fechaLegible(m.vigenteHasta)}</Text>
        </Text>
      </Stack>
      {m.estado !== "revocado" ? <BotonRevocar mandatoId={m.id} /> : null}
    </Stack>
  );
}

async function Contenido() {
  const { uid } = await requerirSesion(RUTA_MANDATOS);
  const [mandatos, prestadores] = await Promise.all([listarMandatos(uid), listarPrestadores(uid)]);
  const hoy = hoySantiago();
  const haySuspendidos = mandatos.some((v) => v.mandato.estado === "suspendido");

  return (
    <Stack gap={6}>
      {haySuspendidos ? (
        <Banner
          status="warning"
          title="Tienes mandatos en pausa por una alerta de riesgo"
          description="Mientras no respondas la alerta en Alertas, kuadrAI no prepara pagos con ellos. Tu plata sigue en tu banco."
          collapsible={false}
        />
      ) : null}

      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Nuevo mandato</Heading>
          {prestadores.length === 0 ? (
            <EmptyState
              title="Aún no tienes prestadores"
              description="Cuando un freelancer registre un acuerdo contigo en kuadrAI, podrás autorizar que te preparemos sus pagos."
              headingLevel={3}
              isCompact
            />
          ) : (
            <FormularioMandato prestadores={prestadores} hoy={hoy} hastaMaximo={sumarDias(hoy, VIGENCIA_MAXIMA_DIAS)} />
          )}
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Tus mandatos</Heading>
          {mandatos.length === 0 ? (
            <EmptyState title="No tienes mandatos" description="Sin un mandato, kuadrAI no deja ningún pago listo para pagar." headingLevel={3} isCompact />
          ) : (
            <Stack gap={4}>
              {mandatos.map((v, i) => (
                <Fragment key={v.mandato.id}>
                  {i > 0 ? <Divider /> : null}
                  <FilaMandato vista={v} hoy={hoy} />
                </Fragment>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
