import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Rol } from "@kuadrai/shared";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { verificarSesion } from "@/lib/auth/session";
import { BotonCerrarSesion } from "./boton-cerrar-sesion";

export const metadata: Metadata = { title: "Inicio" };

const NOMBRE_ROL: Record<Rol, string> = {
  freelancer: "Freelancer",
  pyme: "Pyme",
  contador: "Contador",
};

export default function DashboardPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center" minHeight="100dvh">
      <Stack gap={4} width="100%" maxWidth={640}>
        <Heading level={1}>Hola, qué bueno verte</Heading>
        <Suspense fallback={<Text color="secondary">Cargando tu perfil…</Text>}>
          <ResumenSesion />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function ResumenSesion() {
  // `verificarSesion` usa React `cache`: no repite la verificación del layout.
  const sesion = await verificarSesion();
  if (!sesion) redirect("/login");
  const roles = sesion.roles.map((r) => NOMBRE_ROL[r]);
  return (
    <Card padding={6} width="100%">
      <Stack gap={4}>
        <Stack gap={1}>
          <Text type="label">Tus roles</Text>
          <Text>{roles.length > 0 ? roles.join(" · ") : "Sin rol asignado todavía"}</Text>
        </Stack>
        <Stack hAlign="start">
          <BotonCerrarSesion />
        </Stack>
      </Stack>
    </Card>
  );
}
