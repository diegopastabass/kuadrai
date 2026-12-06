import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { listarConfirmaciones } from "@/lib/data/confirmaciones/consultas";
import { estadoCobroDeBoletas } from "@/lib/data/honorarios/cobro-boleta-servidor";
import { listarBoletasParaAcuerdo, listarContrapartes, listarRegistros, obtenerAcuerdo } from "@/lib/data/honorarios/consultas";
import { calcularMontoRegistro, hoyEnChile, resumenAcuerdo } from "@/lib/data/honorarios/reglas";
import { AvisoLaboral } from "../_componentes/aviso-laboral";
import { textoPeriodo, textoTarifa } from "../_componentes/formato";
import { ResumenMontos } from "../_componentes/resumen";
import { BoletasAcuerdo } from "./boletas-acuerdo";
import { CintaRegistros } from "./cinta-registros";
import { EnviarCliente, type RegistroEnviable } from "./enviar-cliente";
import { LinksCliente } from "./links-cliente";
import { RegistroServicio } from "./registro-servicio";

export const metadata: Metadata = { title: "Acuerdo" };

export default function AcuerdoPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Stack as="main" gap={6} padding={4} hAlign="center">
      <Stack gap={4} width="100%" maxWidth={720}>
        <Stack direction="horizontal" hAlign="start">
          <Button label="Volver a honorarios" variant="ghost" size="sm" href="/honorarios" />
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando el acuerdo…</Text>}>
          <DetalleAcuerdo params={params} />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function DetalleAcuerdo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sesion = await requerirSesion(`/honorarios/${encodeURIComponent(id)}`);
  const acuerdo = await obtenerAcuerdo(sesion.uid, id);
  if (!acuerdo) notFound();
  const [registros, contrapartes, confirmaciones, boletas, cobrosBoletas] = await Promise.all([
    listarRegistros(sesion.uid, acuerdo.id),
    listarContrapartes(sesion.uid),
    listarConfirmaciones(sesion.uid, acuerdo.id),
    listarBoletasParaAcuerdo(sesion.uid, acuerdo.id),
    estadoCobroDeBoletas(sesion.uid, acuerdo.id),
  ]);
  const esFreelancer = acuerdo.freelancerUid === sesion.uid && sesion.roles.includes("freelancer");
  const enviables: RegistroEnviable[] = registros
    .filter((r): r is typeof r & { estado: "registrado" | "enviado" } => r.estado === "registrado" || r.estado === "enviado")
    .map((r) => ({
      id: r.id,
      fecha: r.fecha,
      cantidad: r.cantidad,
      estado: r.estado,
      monto: acuerdo.tarifa.unidad === "proyecto" ? null : calcularMontoRegistro(acuerdo, r.cantidad),
      ...(r.hito ? { hito: r.hito } : {}),
    }));
  const cliente = contrapartes.find((c) => c.id === acuerdo.clienteId);
  const hoy = hoyEnChile();
  const resumen = resumenAcuerdo(acuerdo, registros, hoy);
  const reglas = [
    acuerdo.diasHabilesSolamente ? "solo días hábiles" : "días corridos",
    acuerdo.permiteMedioDia ? "con medio día" : null,
    acuerdo.tarifa.unidad === "hora" ? (acuerdo.permiteHorasExtra ? "con horas extra" : "hasta 8 h por día") : null,
    acuerdo.requiereBte ? "tu cliente emite BTE" : null,
  ].filter(Boolean);

  return (
    <Stack gap={5}>
      <Stack gap={1}>
        <Heading level={1}>{acuerdo.servicio}</Heading>
        <Text>
          {cliente?.nombre ?? "Cliente"} · <Text hasTabularNumbers>{textoTarifa(acuerdo.tarifa)}</Text>
        </Text>
        <Text type="supporting" hasTabularNumbers>
          {textoPeriodo(acuerdo.periodo)} · {reglas.join(" · ")}
        </Text>
      </Stack>

      <Card padding={4}>
        <ResumenMontos resumen={resumen} />
      </Card>

      {acuerdo.estado === "activo" && acuerdo.freelancerUid === sesion.uid ? (
        <Card padding={4}>
          <RegistroServicio
            acuerdo={{
              id: acuerdo.id,
              unidad: acuerdo.tarifa.unidad,
              desde: acuerdo.periodo.desde,
              hasta: acuerdo.periodo.hasta,
              permiteMedioDia: acuerdo.permiteMedioDia,
              permiteHorasExtra: acuerdo.permiteHorasExtra,
            }}
            hoy={hoy}
          />
        </Card>
      ) : (
        <Text color="secondary">Este acuerdo no está activo: ya no se registran servicios.</Text>
      )}

      <CintaRegistros agreementId={acuerdo.id} unidad={acuerdo.tarifa.unidad} registros={registros} />

      {esFreelancer && (acuerdo.estado === "activo" || acuerdo.estado === "cerrado") ? (
        <Card padding={4}>
          <EnviarCliente agreementId={acuerdo.id} unidad={acuerdo.tarifa.unidad} registros={enviables} />
        </Card>
      ) : null}

      <LinksCliente confirmaciones={confirmaciones} />

      {esFreelancer ? <BoletasAcuerdo agreementId={acuerdo.id} boletas={boletas} requiereBte={acuerdo.requiereBte} cobros={cobrosBoletas} /> : null}

      {sesion.roles.includes("pyme") ? <AvisoLaboral /> : null}
    </Stack>
  );
}
