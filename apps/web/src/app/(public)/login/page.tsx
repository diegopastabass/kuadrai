import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { FormularioLogin } from "./formulario-login";

export const metadata: Metadata = { title: "Ingresar" };

export default function LoginPage() {
  return (
    <Stack as="main" gap={4} padding={6} hAlign="center" vAlign="center" minHeight="100dvh">
      <Stack gap={4} width="100%" maxWidth={400}>
        {/* Vuelta a la landing pública (ruta base). */}
        <Stack direction="horizontal">
          <Button label="← Volver al inicio" variant="ghost" size="sm" href="/" />
        </Stack>
        <Stack gap={1} hAlign="center">
          {/* Logo animado "match" (variante auto: claro/oscuro por prefers-color-scheme,
              sin movimiento con prefers-reduced-motion). Se anima una vez al cargar. */}
          <Heading level={1} justify="center">
            <Link href="/" aria-label="Ingresa a kuadrAI · volver al inicio">
              <img src="/brand/anim/kuadrai-anim-2-match.svg" alt="" width={232} height={72} />
            </Link>
          </Heading>
          <Text color="secondary" justify="center">
            Tu plata, cuadrada al toque.
          </Text>
        </Stack>
        <Card padding={6} width="100%">
          {/* useSearchParams lee la URL en el request: va tras un Suspense. */}
          <Suspense fallback={<Text color="secondary">Cargando…</Text>}>
            <FormularioLogin />
          </Suspense>
        </Card>
      </Stack>
    </Stack>
  );
}
