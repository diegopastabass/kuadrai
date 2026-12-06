import type { Metadata } from "next";
import { Suspense } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { hayUrlPublica } from "@/lib/data/cobros/esquemas";
import { ESTADOS_COBRO_SIMULABLES, proveedorEsMock } from "@/lib/data/cobros/proveedor";
import { listarCobros } from "@/lib/data/cobros/repositorio";
import { FormularioCobro } from "./formulario-cobro";
import { TablaCobros, type FilaCobro } from "./tabla-cobros";

export const metadata: Metadata = { title: "Cobros" };

export default function CobrosPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Cobros</Heading>
          <Text color="secondary">Crea un link de cobro, mándaselo a tu cliente y mira cuándo te pagó.</Text>
        </Stack>
        <Banner
          status="info"
          title="kuadrAI no mueve tu plata: el pago lo hace tu cliente en Payku"
          description="Nosotros creamos el link y verificamos el pago con Payku antes de marcarlo como pagado."
          collapsible={false}
        />
        <Card padding={6} width="100%">
          <Stack gap={4}>
            <Heading level={2}>Nuevo cobro</Heading>
            <FormularioCobro />
          </Stack>
        </Card>
        <Stack gap={3}>
          <Heading level={2}>Tus cobros</Heading>
          <Suspense fallback={<Text color="secondary">Cargando tus cobros…</Text>}>
            <ListaCobros />
          </Suspense>
        </Stack>
      </Stack>
    </Stack>
  );
}

const SIMULABLES: ReadonlySet<string> = new Set(ESTADOS_COBRO_SIMULABLES);

async function ListaCobros() {
  // Frontera DAL (React `cache`: no repite la verificación del layout).
  const { uid } = await requerirSesion("/cobros");
  const [cobros, esMock] = [await listarCobros(uid), proveedorEsMock()];
  const proveedorActivo = esMock ? "mock" : "payku";
  const urlPublica = hayUrlPublica(process.env.KUADRAI_ORIGEN_APP);
  const filas: FilaCobro[] = cobros.map((c) => ({
    id: c.id,
    referencia: c.referencia,
    asunto: c.asunto,
    montoClp: formatearClp(clp(c.monto)),
    estado: c.estado,
    ...(c.url ? { url: c.url } : {}),
    puedeSimular: esMock && c.provider === "mock" && SIMULABLES.has(c.estado),
    // Solo lectura en el render: la reconsulta la dispara el usuario con el botón.
    puedeActualizar: Boolean(c.url) && c.provider === proveedorActivo && SIMULABLES.has(c.estado),
    verificando: c.reconsultaPendiente && SIMULABLES.has(c.estado),
  }));
  return (
    <Stack gap={3}>
      {esMock ? (
        <Text type="supporting" color="secondary">
          Modo demo: sin token de Payku los links son de prueba y puedes simular el pago.
        </Text>
      ) : null}
      {!urlPublica ? (
        <Banner
          status="warning"
          title="Sin URL pública, Payku no podrá notificar; usa Actualizar estado"
          collapsible={false}
        />
      ) : null}
      <TablaCobros cobros={filas} />
    </Stack>
  );
}
