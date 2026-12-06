import { Suspense } from "react";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { obtenerPerfil } from "@/lib/data/inicio/consultas";
import { SalidaIngreso } from "@/components/ingreso/pantalla-ingreso";
import { NavegacionApp } from "./navegacion";

/**
 * Layout de la app protegida. Es **UX, no frontera de seguridad**: evita
 * pintar la app a quien no tiene sesión y lo manda a /login?next=… Los layouts
 * no se re-renderizan en cada navegación ni protegen route handlers o Server
 * Actions, así que cada página, handler, action y acceso a datos llama
 * `requerirSesion()` por su cuenta (patrón DAL, ver apps/web/AGENTS.md).
 *
 * Con `cacheComponents`, leer `cookies()` fuera de un <Suspense> es error de
 * build: la guardia va dentro de un boundary.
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
  // Sin argumento: `next` sale de la ruta que dejó el proxy.
  await requerirSesion();
  const perfil = await obtenerPerfil();
  return (
    <>
      {/* Antes del menú: el menú corre a la derecha a lo que le sigue. */}
      <SalidaIngreso />
      <NavegacionApp nombre={perfil.nombre} roles={perfil.roles} />
      {children}
    </>
  );
}
