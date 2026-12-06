import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { RUTA_COPILOTO, obtenerCopiloto } from "@/lib/data/copiloto/consultas";
import { TEXTO_IMPUTACION_RENTA } from "@/lib/data/mis-cuentas/resumen";
import { Bolsa } from "./_componentes/bolsa";
import { Calculadora } from "./_componentes/calculadora";
import { Calendario } from "./_componentes/calendario";
import { Exportar } from "./_componentes/exportar";
import { QuienRetiene } from "./_componentes/quien-retiene";

export const metadata: Metadata = { title: "Copiloto tributario" };

const AVISO = "No es asesoría tributaria; ante dudas, revísalo con tu contador.";

export default function CopilotoPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={1120}>
        <Stack gap={1}>
          <Heading level={1}>Copiloto tributario</Heading>
          <Text color="secondary">Por cuánto boletear, quién te retiene, cuánto apartar y qué viene, con la fórmula y la fuente de cada cifra.</Text>
        </Stack>
        <Banner status="info" title={AVISO} collapsible={false} />
        <Suspense fallback={<Text color="secondary">Cargando tu copiloto…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

function Seccion({ id, titulo, bajada, children }: { id: string; titulo: string; bajada?: string; children: ReactNode }) {
  return (
    <Stack as="section" gap={4} aria-labelledby={id}>
      <Stack gap={1}>
        <Heading level={2} id={id}>
          {titulo}
        </Heading>
        {bajada ? (
          <Text type="supporting" color="secondary">
            {bajada}
          </Text>
        ) : null}
      </Stack>
      {children}
    </Stack>
  );
}

async function Contenido() {
  // Frontera DAL: la página no confía en el layout. La fecha de hoy se lee
  // dentro de obtenerCopiloto, después de la sesión (dentro de este boundary).
  const { uid } = await requerirSesion(RUTA_COPILOTO);
  const copiloto = await obtenerCopiloto(uid);
  const anio = copiloto.tipo === "ok" ? copiloto.resumen.anio : undefined;

  return (
    <Stack gap={8}>
      <Seccion id="titulo-calculadora" titulo="¿Por cuánto boleteo?" bajada="Calcula el bruto para recibir un líquido, o al revés, según el año de emisión.">
        <Calculadora anioInicial={anio} />
      </Seccion>

      <Seccion id="titulo-quien" titulo="¿Quién me retiene?" bajada="Depende de a quién le boleteas.">
        <QuienRetiene />
      </Seccion>

      {copiloto.tipo === "sin_rol" ? (
        <Text type="supporting" color="secondary">
          La bolsa de impuestos, el calendario y el resumen anual son para quienes boletean honorarios.
        </Text>
      ) : (
        <>
          {copiloto.resumen.origen === "demo" ? (
            <Banner status="warning" title="Estás viendo datos de demostración" description="Son sintéticos, no tus cuentas reales." collapsible={false} />
          ) : null}
          {copiloto.truncado ? (
            <Banner status="warning" title="Tienes muchos documentos" description="Usamos los primeros 1.000 de cada tipo: las cifras pueden quedar cortas." collapsible={false} />
          ) : null}

          <Seccion id="titulo-bolsa" titulo="Tu bolsa de impuestos" bajada="Lo que te toca pagar a ti por las boletas en que tu cliente no retuvo.">
            <Bolsa bolsa={copiloto.bolsa} guardada={copiloto.bolsaGuardada} />
          </Seccion>

          <Seccion id="titulo-calendario" titulo="Lo que viene" bajada="Tus próximas fechas tributarias.">
            <Calendario hitos={copiloto.calendario} hoy={copiloto.resumen.hoy} />
          </Seccion>

          <Seccion
            id="titulo-resumen"
            titulo={`Resumen anual ${copiloto.resumen.anio}`}
            bajada="Por mes: boletas, bruto, retención, PPM y líquido, más el detalle de cada boleta. Sin nombres ni RUT de tus clientes. Sirve para tu contador o para revisar la propuesta del SII en abril."
          >
            <Exportar anio={copiloto.resumen.anio} />
            <Text type="supporting" color="secondary">
              {TEXTO_IMPUTACION_RENTA}
            </Text>
          </Seccion>
        </>
      )}

      <Text type="supporting" color="secondary">
        {`Tasas de retención de la Ley 21.133 (sii.cl/destacados/boletas_honorarios/aumento_gradual.html). F29: día 20 del mes siguiente si declaras y pagas por internet, si no el 12, o el hábil siguiente (sii.cl). ${AVISO}`}
      </Text>
    </Stack>
  );
}
