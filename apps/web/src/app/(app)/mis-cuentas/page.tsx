import type { Metadata } from "next";
import { Suspense } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { obtenerMisCuentas } from "@/lib/data/mis-cuentas/consultas";
import { nombreMes } from "@/lib/data/mis-cuentas/resumen";
import { BoletasDelAnio } from "./_componentes/boletas-del-anio";
import { Glosario } from "./_componentes/glosario";
import { LoQueViene } from "./_componentes/lo-que-viene";
import { TarjetasPrincipales } from "./_componentes/tarjetas-principales";

export const metadata: Metadata = { title: "Mis cuentas" };

const AVISO = "No es asesoría tributaria; ante dudas, revísalo con tu contador.";

export default function MisCuentasPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={1120}>
        <Stack gap={1}>
          <Heading level={1}>Mis cuentas</Heading>
          <Text color="secondary">Lo que ganaste, lo que te retuvieron y lo que te deben, sin letra chica.</Text>
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando tus cuentas…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function Contenido() {
  // Frontera DAL: la página no confía en el layout. La fecha de hoy se lee
  // dentro de obtenerMisCuentas, después de la sesión (dentro de este boundary).
  const { uid } = await requerirSesion("/mis-cuentas");
  const cuentas = await obtenerMisCuentas(uid);

  if (cuentas.tipo === "sin_rol") {
    return (
      <EmptyState
        title="Esta vista es para quienes boletean honorarios"
        description="Si emites facturas o recibes boletas, tus documentos y vencimientos están en Documentos SII."
        headingLevel={2}
        actions={<Button label="Ir a Documentos SII" variant="primary" href="/documentos" />}
      />
    );
  }

  const { resumen, truncado } = cuentas;
  return (
    <Stack gap={8}>
      <Banner status="info" title={AVISO} collapsible={false} />
      {resumen.origen === "demo" ? (
        <Banner
          status="warning"
          title="Estás viendo datos de demostración"
          description="Son sintéticos, no tus cuentas reales. Para ver las tuyas, sube tu archivo del SII en Documentos SII."
          collapsible={false}
        />
      ) : null}
      {resumen.demoOmitidas > 0 ? (
        <Text type="supporting" color="secondary">
          {`Dejamos fuera ${resumen.demoOmitidas === 1 ? "1 boleta" : `${resumen.demoOmitidas} boletas`} de demostración para no mezclarlas con tus datos.`}
        </Text>
      ) : null}
      {truncado ? (
        <Banner status="warning" title="Tienes muchos documentos" description="Mostramos los primeros 1.000 de cada tipo: las cifras pueden quedar cortas." collapsible={false} />
      ) : null}

      <Stack as="section" gap={4} aria-labelledby="titulo-resumen">
        <Stack gap={1}>
          <Heading level={2} id="titulo-resumen">
            {`Tu plata en ${nombreMes(resumen.mes)}`}
          </Heading>
          <Text type="supporting" color="secondary">
            {resumen.origen === "sin_datos"
              ? "Todavía no vemos boletas tuyas. Cuando emitas o importes tus boletas de honorarios, las cifras aparecen aquí."
              : "Montos de tus boletas de honorarios (BHE) emitidas, en pesos."}
          </Text>
        </Stack>
        <TarjetasPrincipales resumen={resumen} />
      </Stack>

      <Stack as="section" gap={4} aria-labelledby="titulo-lo-que-viene">
        <Heading level={2} id="titulo-lo-que-viene">
          Lo que viene
        </Heading>
        <LoQueViene pasos={resumen.pasos} hoy={resumen.hoy} />
      </Stack>

      <Stack as="section" gap={4} aria-labelledby="titulo-boletas">
        <Stack gap={1}>
          <Heading level={2} id="titulo-boletas">
            {`Tus boletas de ${resumen.anio}`}
          </Heading>
          <Text type="supporting" color="secondary">
            Para cada boleta, quién paga la retención al SII: tu cliente o tú.
          </Text>
        </Stack>
        <BoletasDelAnio boletas={resumen.boletasDelAnio} anio={resumen.anio} />
      </Stack>

      <Stack as="section" gap={4} aria-labelledby="titulo-glosario">
        <Heading level={2} id="titulo-glosario">
          ¿Qué es esto?
        </Heading>
        <Glosario anio={resumen.anio} />
      </Stack>

      <Text type="supporting" color="secondary">
        {`Tasas de retención de la Ley 21.133 (sii.cl) y plazos según la tabla de configuración con fuente en sii.cl. ${AVISO}`}
      </Text>
    </Stack>
  );
}
