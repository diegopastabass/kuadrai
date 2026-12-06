import type { Metadata } from "next";
import { Suspense } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { ESTADOS_COBRO_SIMULABLES, proveedorEsMock } from "@/lib/data/cobros/proveedor";
import { listarVentas } from "@/lib/data/ventas/consultas";
import { ChatVenta } from "./chat-venta";
import { TablaVentas, type FilaVenta } from "./tabla-ventas";

export const metadata: Metadata = { title: "Ventas por chat" };

export default function VentasPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Ventas por chat</Heading>
          <Text color="secondary">Cuéntanos la venta en una línea y te armamos el link de cobro para que se lo compartas a tu cliente.</Text>
        </Stack>
        <Banner
          status="info"
          title="Tú confirmas y tú compartes el link"
          description="Leemos tu mensaje con reglas fijas (sin IA) y no ejecutamos nada de lo que diga. No le escribimos a nadie: el pago lo hace tu cliente en Payku."
          collapsible={false}
        />
        <Card padding={6} width="100%">
          <Stack gap={4}>
            <Heading level={2}>Nueva venta</Heading>
            <ChatVenta />
          </Stack>
        </Card>
        <Stack gap={3}>
          <Heading level={2}>Tus ventas</Heading>
          <Suspense fallback={<Text color="secondary">Cargando tus ventas…</Text>}>
            <ListaVentas />
          </Suspense>
        </Stack>
      </Stack>
    </Stack>
  );
}

const SIMULABLES: ReadonlySet<string> = new Set(ESTADOS_COBRO_SIMULABLES);

async function ListaVentas() {
  const { uid } = await requerirSesion("/ventas");
  const [ventas, esMock] = [await listarVentas(uid), proveedorEsMock()];
  const proveedorActivo = esMock ? "mock" : "payku";
  const filas: FilaVenta[] = ventas.map((v) => ({
    id: v.id,
    referencia: v.referencia,
    detalle: v.asunto.replace(/^Venta:\s*/, ""),
    cliente: v.cliente ?? "—",
    montoClp: formatearClp(clp(v.monto)),
    estado: v.estado,
    ...(v.url ? { url: v.url } : {}),
    puedeSimular: esMock && v.provider === "mock" && SIMULABLES.has(v.estado),
    puedeActualizar: Boolean(v.url) && v.provider === proveedorActivo && SIMULABLES.has(v.estado),
    verificando: v.reconsultaPendiente && SIMULABLES.has(v.estado),
  }));
  return (
    <Stack gap={3}>
      {esMock ? (
        <Text type="supporting" color="secondary">
          Modo demo: sin token de Payku los links son de prueba y puedes simular el pago.
        </Text>
      ) : null}
      <TablaVentas ventas={filas} />
    </Stack>
  );
}
