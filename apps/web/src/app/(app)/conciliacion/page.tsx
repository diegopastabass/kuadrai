import type { Metadata } from "next";
import { Suspense } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { requerirSesion } from "@/lib/auth/session";
import { RUTA_CONCILIACION } from "@/lib/data/conciliacion/esquemas";
import { obtenerCuadre } from "@/lib/data/cuadre/consultas";
import { ModoCuadre } from "./modo-cuadre";

export const metadata: Metadata = { title: "Conciliación · Modo cuadre" };

/**
 * "Modo cuadre" (T-15): la cartola a la izquierda, las prefacturas y cobros al
 * centro y las facturas a la derecha, unidas por las líneas de match (el gesto
 * del logo). Desde aquí se suben cartolas y el RCV, y se confirman o rechazan
 * las coincidencias con las acciones de conciliación de siempre.
 */
export default function ConciliacionPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={1480}>
        <Stack gap={2}>
          <Stack direction="horizontal" gap={3} vAlign="center" wrap="wrap">
            <Heading level={1}>Conciliación</Heading>
            <Token label="Modo cuadre" color="teal" size="sm" icon={<Icon icon="checkDouble" />} />
          </Stack>
          <Text color="secondary">
            Sube tu cartola y tu Registro de Compras y Ventas: separamos movimientos, prefacturas y facturas, y te mostramos con una línea qué calza con qué,
            cuánta confianza tenemos y por qué. Si calza casi con certeza la cuadramos sola; si no, te preguntamos.
          </Text>
        </Stack>
        <Suspense
          fallback={
            <Stack gap={4} aria-busy="true">
              <Text color="secondary">Armando tu mesa de cuadre…</Text>
              <Skeleton height={120} />
              <Skeleton height={420} />
            </Stack>
          }
        >
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function Contenido() {
  const { uid } = await requerirSesion(RUTA_CONCILIACION);
  const vista = await obtenerCuadre(uid);
  return <ModoCuadre vista={vista} />;
}
