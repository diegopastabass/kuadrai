import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { obtenerConfirmacionPublica, type VistaConfirmacion } from "@/lib/data/confirmaciones/consultas";
import { ipDelCliente } from "@/lib/data/confirmaciones/red";
import { FormularioDecision } from "./formulario-decision";

/**
 * Página PÚBLICA y sin cuenta donde el cliente confirma u objeta los días
 * (§6.3, T-18). El proxy no la protege: la credencial es el token del link.
 *
 * - `referrer: no-referrer`: el token (en la ruta) nunca viaja en el Referer. El líder
 *   agrega en next.config los headers `Referrer-Policy: no-referrer` y
 *   `Cache-Control: no-store` para `/confirmar/:path*`.
 * - El token va en la ruta y aparecería en los logs de acceso: en el deploy se agrega
 *   una exclusión de Cloud Logging para `/confirmar/` (pendiente del líder, con el rollout).
 * - `robots: noindex`: ningún buscador la guarda.
 * - El token no se loguea; los errores se registran solo por su nombre.
 */
export const metadata: Metadata = {
  title: "Confirmar servicios",
  referrer: "no-referrer",
  robots: { index: false, follow: false, nocache: true },
};

export default function ConfirmarPage({ params }: PageProps<"/confirmar/[token]">) {
  return (
    <Stack as="main" gap={4} padding={4} hAlign="center" minHeight="100dvh">
      <Stack gap={4} width="100%" maxWidth={560}>
        <Stack gap={1} hAlign="center">
          {/* SVG animado de la marca: next/image no lo optimiza. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/anim/kuadrai-anim-2-match.svg" alt="kuadrAI" width={174} height={54} />
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando los días a confirmar…</Text>}>
          <Contenido params={params} />
        </Suspense>
        <Text type="supporting" justify="center">
          kuadrAI no mueve tu plata: esta página solo registra tu respuesta.
        </Text>
      </Stack>
    </Stack>
  );
}

async function Contenido({ params }: Pick<PageProps<"/confirmar/[token]">, "params">) {
  const { token } = await params;
  const ip = ipDelCliente((await headers()).get("x-forwarded-for"));
  let vista: VistaConfirmacion;
  try {
    vista = await obtenerConfirmacionPublica(token, ip);
  } catch (e) {
    // Sin el token ni datos de la persona: solo el tipo de error.
    console.error("[confirmar] no se pudo cargar", e instanceof Error ? e.name : "desconocido");
    return (
      <Card padding={5}>
        <Banner status="error" title="No pudimos cargar esta página." description="Inténtalo de nuevo en un momento." collapsible={false} />
      </Card>
    );
  }

  if (vista.estado !== "vigente") {
    return (
      <Card padding={5}>
        <Stack gap={3}>
          <Heading level={1}>{vista.estado === "usado" ? "Respuesta ya registrada" : vista.estado === "limitado" ? "Un momento" : "Link no disponible"}</Heading>
          <Banner status={vista.estado === "usado" ? "success" : "warning"} title={vista.mensaje} collapsible={false} />
        </Stack>
      </Card>
    );
  }

  return <FormularioDecision token={token} vista={vista} />;
}
