import type { Metadata } from "next";
import { Suspense } from "react";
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
        <Stack gap={1} hAlign="center">
          <Heading level={1} justify="center">
            Ingresa a kuadrAI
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
