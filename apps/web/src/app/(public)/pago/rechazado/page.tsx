import type { Metadata } from "next";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TEXTOS_RETORNO } from "@/lib/data/cobros/retorno";

/**
 * Página PÚBLICA de regreso desde Payku (T-50, docs/payku-urls.md). La ve el
 * cliente de la pyme, sin cuenta en kuadrAI. Diseño mínimo: Diego la rediseña.
 *
 * - No lee parámetros de la URL ni datos del cobro: lo que Payku agregue al
 *   regreso no es confiable. El estado real lo decide el webhook + reconsulta.
 * - Sin montos, sin datos personales; `noindex` y `no-referrer`.
 */
export const metadata: Metadata = {
  title: "Pago no completado",
  referrer: "no-referrer",
  robots: { index: false, follow: false, nocache: true },
};

export default function PagoRechazadoPage() {
  const textos = TEXTOS_RETORNO.rechazado;
  return (
    <Stack as="main" gap={4} padding={4} hAlign="center" minHeight="100dvh">
      <Stack gap={4} width="100%" maxWidth={560}>
        <Stack gap={1} hAlign="center">
          {/* SVG animado de la marca: next/image no lo optimiza. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/anim/kuadrai-anim-2-match.svg" alt="kuadrAI" width={174} height={54} />
        </Stack>
        <Card padding={5}>
          <Stack gap={3}>
            <Heading level={1}>{textos.titulo}</Heading>
            <Banner status="warning" title={textos.cuerpo} collapsible={false} />
          </Stack>
        </Card>
        <Text type="supporting" justify="center">
          {TEXTOS_RETORNO.pie}
        </Text>
      </Stack>
    </Stack>
  );
}
