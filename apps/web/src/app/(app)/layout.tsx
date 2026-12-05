import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { verificarSesion } from "@/lib/auth/session";

/**
 * Layout de la app protegida. Verifica la session cookie en el servidor
 * (firma + revocación) y redirige a /login si no es válida. El proxy solo hace
 * el chequeo optimista de presencia de la cookie.
 *
 * Con `cacheComponents`, leer `cookies()` fuera de un <Suspense> es error de
 * build: la guardia va dentro de un boundary y los hijos solo se renderizan
 * cuando la sesión ya está verificada.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <Stack as="main" padding={8} hAlign="center" vAlign="center" minHeight="100dvh">
          <Text color="secondary">Verificando tu sesión…</Text>
        </Stack>
      }
    >
      <GuardiaSesion>{children}</GuardiaSesion>
    </Suspense>
  );
}

async function GuardiaSesion({ children }: { children: React.ReactNode }) {
  const sesion = await verificarSesion();
  if (!sesion) redirect("/login");
  return children;
}
