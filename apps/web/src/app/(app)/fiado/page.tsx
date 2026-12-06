import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { Suspense } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { RUTA_FIADO } from "@/lib/data/fiado/esquemas";
import { textoRecordatorio } from "@/lib/data/fiado/recordatorio";
import { listarLibretas, type LibretaVista } from "@/lib/data/fiado/repositorio";
import { FormularioCliente } from "./formulario-cliente";
import { LibretaCliente, type LibretaClienteVista } from "./libreta-cliente";

export const metadata: Metadata = { title: "Fiado" };

export default function FiadoPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Libreta de fiado</Heading>
          <Text color="secondary">Anota lo que fiaste, registra los abonos y cobra por partes con un link de Payku.</Text>
        </Stack>
        <Banner
          status="info"
          title="Tu cliente paga en Payku; kuadrAI no toca la plata ni le escribe"
          description="Lo pagado por link se descuenta solo cuando Payku confirma el pago. Los recordatorios los mandas tú."
          collapsible={false}
        />
        <Card padding={6} width="100%">
          <Stack gap={4}>
            <Heading level={2}>Nuevo cliente</Heading>
            <FormularioCliente />
          </Stack>
        </Card>
        <Stack gap={3}>
          <Heading level={2}>Tus clientes</Heading>
          <Suspense fallback={<Text color="secondary">Cargando tu libreta…</Text>}>
            <Libretas />
          </Suspense>
        </Stack>
      </Stack>
    </Stack>
  );
}

const $ = (n: number) => formatearClp(clp(n));
const fecha = new Intl.DateTimeFormat("es-CL", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Santiago" });
/** "15.000" para prellenar el monto del link (sin "$"). */
const miles = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 0 });

function vista(l: LibretaVista): LibretaClienteVista {
  const { saldo } = l;
  const saldoClp = $(Math.abs(saldo.saldo));
  return {
    id: l.id,
    clienteNombre: l.clienteNombre,
    saldo: saldo.saldo,
    saldoClp,
    ...(l.tope !== undefined ? { topeClp: $(l.tope) } : {}),
    cercaDelTope: l.tope !== undefined && saldo.saldo * 10 >= l.tope * 8,
    ...(saldo.abonadoPorLink > 0 ? { abonadoPorLinkClp: $(saldo.abonadoPorLink) } : {}),
    ...(saldo.enCurso > 0 ? { enCursoClp: $(saldo.enCurso) } : {}),
    saldoConfiable: l.saldoConfiable,
    // Claves de idempotencia: nuevas en cada render (refresh() tras guardar las renueva).
    claves: { cargo: randomUUID(), abono: randomUUID(), link: randomUUID() },
    disponibleParaLink: saldo.disponibleParaLink > 0 ? miles.format(saldo.disponibleParaLink) : "",
    movimientos: l.movimientos.map((m) => ({
      id: m.id,
      fecha: fecha.format(m.creadoEn),
      tipo: m.tipo,
      detalle: m.detalle,
      porLink: m.porLink,
      montoClp: $(m.monto),
    })),
    linksAbiertos: l.linksAbiertos.map((c) => ({ id: c.id, referencia: c.referencia, montoClp: $(c.monto), estado: c.estado, ...(c.url ? { url: c.url } : {}) })),
    recordatorio: textoRecordatorio({ nombre: l.clienteNombre, saldoClp, ...(l.linksAbiertos[0]?.url ? { url: l.linksAbiertos[0].url } : {}) }),
  };
}

async function Libretas() {
  const { uid } = await requerirSesion(RUTA_FIADO);
  const libretas = await listarLibretas(uid);
  if (libretas.length === 0) {
    return (
      <EmptyState
        title="Tu libreta está vacía"
        description="Agrega a tu primer cliente para empezar a anotar lo que le fías."
        headingLevel={3}
        isCompact
      />
    );
  }
  return (
    <Stack gap={4}>
      {libretas.map((l) => (
        <LibretaCliente key={l.id} libreta={vista(l)} />
      ))}
    </Stack>
  );
}
