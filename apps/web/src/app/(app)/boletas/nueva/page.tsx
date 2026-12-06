import type { Metadata } from "next";
import { Suspense } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { BuscadorRazonSocial } from "@/components/razon-social/buscador-razon-social";
import { requerirSesion } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Preparar boleta" };

/**
 * "Preparar boleta" (T-41): paso 1, a quién se le emite. La razón social se
 * sugiere desde los datos propios del usuario y siempre se confirma. El cálculo
 * de la boleta es T-19. kuadrAI no emite: la persona emite en sii.cl.
 */
export default function PrepararBoletaPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={720}>
        <Stack gap={2}>
          <Heading level={1}>Preparar boleta</Heading>
          <Text color="secondary">Deja lista la información para emitir sin errores.</Text>
        </Stack>
        <Banner
          status="info"
          title="kuadrAI te ayuda a preparar la boleta; la emites tú en sii.cl"
          description="Nunca te pedimos tu clave tributaria ni consultamos el SII por ti: buscamos solo en tus propios datos."
          collapsible={false}
        />
        <Card padding={6} width="100%">
          <Stack gap={4}>
            <Stack gap={1}>
              <Text type="supporting" color="secondary">
                Paso 1
              </Text>
              <Heading level={2}>¿A quién le emites?</Heading>
              <Text color="secondary">
                Escribe el RUT de la empresa y te sugerimos su razón social (no el nombre de fantasía) a partir de tus contrapartes y documentos.
              </Text>
            </Stack>
            <Suspense fallback={<Text color="secondary">Cargando…</Text>}>
              <PasoContraparte />
            </Suspense>
          </Stack>
        </Card>
      </Stack>
    </Stack>
  );
}

async function PasoContraparte() {
  // Frontera DAL (React `cache`: no repite la verificación del layout).
  await requerirSesion("/boletas/nueva");
  return <BuscadorRazonSocial />;
}
