import type { Metadata } from "next";
import { Suspense } from "react";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { sumarDias } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { listarContrapartes } from "@/lib/data/honorarios/consultas";
import { hoyEnChile } from "@/lib/data/honorarios/reglas";
import { FormularioAcuerdo } from "./formulario-acuerdo";

export const metadata: Metadata = { title: "Nuevo acuerdo" };

export default function NuevoAcuerdoPage() {
  return (
    <Stack as="main" gap={6} padding={4} hAlign="center">
      <Stack gap={4} width="100%" maxWidth={560}>
        <Stack direction="horizontal" hAlign="start">
          <Button label="Volver a honorarios" variant="ghost" size="sm" href="/honorarios" />
        </Stack>
        <Heading level={1}>Nuevo acuerdo</Heading>
        <Suspense fallback={<Text color="secondary">Cargando tus clientes…</Text>}>
          <Formulario />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function Formulario() {
  const sesion = await requerirSesion("/honorarios/nuevo");
  if (!sesion.roles.includes("freelancer")) {
    return <EmptyState title="Solo quien presta servicios crea acuerdos" description="Esta sección es para el rol freelancer." headingLevel={2} />;
  }
  const contrapartes = await listarContrapartes(sesion.uid);
  if (contrapartes.length === 0) {
    return (
      <EmptyState
        title="Aún no tienes clientes"
        description="Agrega primero una contraparte (pyme o persona) para crear un acuerdo con ella."
        headingLevel={2}
      />
    );
  }
  const hoy = hoyEnChile();
  return <FormularioAcuerdo contrapartes={contrapartes} hoy={hoy} hastaSugerido={sumarDias(hoy, 30)} />;
}
