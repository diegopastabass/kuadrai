import type { Metadata } from "next";
import { Suspense } from "react";
import { avisosDocumento } from "@kuadrai/integrations/sii";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { fechaDeHoy, listarDocumentos, listarObligaciones } from "@/lib/data/documentos/consultas";
import { hayFiltros, parsearFiltros } from "@/lib/data/documentos/filtros";
import { aFilaDocumento, aFilaObligacion } from "@/lib/data/documentos/presentacion";
import { agruparObligaciones } from "@/lib/data/documentos/vencimientos";
import { AccionesSii } from "./acciones-sii";
import { FiltrosDocumentos } from "./filtros-documentos";
import { TablaDocumentos } from "./tabla-documentos";
import { Vencimientos } from "./vencimientos";

export const metadata: Metadata = { title: "Documentos SII" };

export default function DocumentosPage({ searchParams }: PageProps<"/documentos">) {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={1120}>
        <Stack gap={1}>
          <Heading level={1}>Documentos SII</Heading>
          <Text color="secondary">Tus facturas, boletas y deudas tributarias en un solo lugar.</Text>
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando tus documentos…</Text>}>
          <ContenidoDocumentos searchParams={searchParams} />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function ContenidoDocumentos({ searchParams }: Pick<PageProps<"/documentos">, "searchParams">) {
  // Frontera DAL: la página no confía en el layout.
  const { uid } = await requerirSesion("/documentos");
  const filtros = parsearFiltros(await searchParams);
  const [listado, obligaciones, hoy] = await Promise.all([listarDocumentos(uid, filtros), listarObligaciones(uid), fechaDeHoy()]);

  const grupos = agruparObligaciones(obligaciones, hoy);
  const filasObligacion = {
    vencidas: grupos.vencidas.map((o) => aFilaObligacion(o, hoy)),
    proximas: grupos.proximas.map((o) => aFilaObligacion(o, hoy)),
    futuras: grupos.futuras.map((o) => aFilaObligacion(o, hoy)),
  };
  const filas = listado.documentos.map((d) => aFilaDocumento(d, avisosDocumento(d)));
  const { resumen } = listado;

  return (
    <Stack gap={8}>
      <Banner
        status="info"
        title="Datos de demostración"
        description="Los documentos sincronizados son sintéticos. Para tus datos reales, sube el archivo del Registro de Compras y Ventas que descargas tú desde sii.cl: nunca pedimos tu clave tributaria."
        collapsible={false}
      />

      <Stack as="section" gap={4}>
        <Heading level={2}>
          Deudas y vencimientos
        </Heading>
        <Stack direction="horizontal" gap={4} wrap="wrap">
          <Card padding={4}>
            <Stack gap={1}>
              <Text type="label">Te deben (documentos emitidos impagos)</Text>
              <Text size="xl" weight="semibold" hasTabularNumbers className="k-num">
                {formatearClp(clp(resumen.porCobrar))}
              </Text>
              <Text type="supporting" color="secondary">
                {resumen.documentosPorCobrar === 1 ? "1 documento" : `${resumen.documentosPorCobrar} documentos`}
              </Text>
            </Stack>
          </Card>
          <Card padding={4}>
            <Stack gap={1}>
              <Text type="label">Debes (documentos recibidos impagos)</Text>
              <Text size="xl" weight="semibold" hasTabularNumbers className="k-num">
                {formatearClp(clp(resumen.porPagar))}
              </Text>
              <Text type="supporting" color="secondary">
                {resumen.documentosPorPagar === 1 ? "1 documento" : `${resumen.documentosPorPagar} documentos`}
              </Text>
            </Stack>
          </Card>
        </Stack>
        <Vencimientos {...filasObligacion} pagadas={grupos.pagadas.length} />
      </Stack>

      <Stack as="section" gap={4}>
        <Heading level={2}>
          Traer documentos
        </Heading>
        <AccionesSii />
      </Stack>

      <Stack as="section" gap={4}>
        <Heading level={2}>
          Tus documentos
        </Heading>
        <FiltrosDocumentos key={JSON.stringify(filtros)} inicial={filtros} />
        <Text color="secondary" aria-live="polite">
          {filas.length === 1 ? "1 documento" : `${filas.length} documentos`}
          {hayFiltros(filtros) ? " con estos filtros" : ""}
        </Text>
        {listado.truncado ? (
          <Banner status="warning" title="Mostramos solo los primeros documentos" description="Tienes muchos documentos: usa los filtros para acotar." collapsible={false} />
        ) : null}
        <TablaDocumentos
          filas={filas}
          vacio={
            listado.totalSinFiltrar === 0
              ? { titulo: "Aún no tienes documentos", descripcion: "Sincroniza la demo o sube el archivo del RCV que descargas desde sii.cl." }
              : { titulo: "Ningún documento calza con los filtros", descripcion: "Prueba con otro rango de fechas o limpia los filtros." }
          }
        />
      </Stack>
    </Stack>
  );
}
