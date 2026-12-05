import type { Metadata } from "next";
import { Suspense } from "react";
import { formatearClp, type ServiceEntry } from "@kuadrai/shared";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { requerirSesion } from "@/lib/auth/session";
import { listarAcuerdos, listarContrapartes, listarRegistrosDelUsuario } from "@/lib/data/honorarios/consultas";
import { formatearCantidad, hoyEnChile, resumenAcuerdo } from "@/lib/data/honorarios/reglas";
import { AvisoLaboral } from "./_componentes/aviso-laboral";
import { textoTarifa } from "./_componentes/formato";

export const metadata: Metadata = { title: "Honorarios" };

export default function HonorariosPage() {
  return (
    <Stack as="main" gap={6} padding={4} hAlign="center">
      <Stack gap={4} width="100%" maxWidth={720}>
        <Heading level={1}>Servicios a honorarios</Heading>
        <Suspense fallback={<Text color="secondary">Cargando tus acuerdos…</Text>}>
          <Acuerdos />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function Acuerdos() {
  const sesion = await requerirSesion("/honorarios");
  const esFreelancer = sesion.roles.includes("freelancer");
  const esPyme = sesion.roles.includes("pyme");

  if (!esFreelancer) {
    return (
      <Stack gap={4}>
        <EmptyState
          title="Aquí registran sus servicios quienes boletean"
          description="Cuando un freelancer que contratas te pida confirmar días u horas, lo verás en tu vista Hoy."
          headingLevel={2}
        />
        {esPyme ? <AvisoLaboral /> : null}
      </Stack>
    );
  }

  const [acuerdos, registros, contrapartes] = await Promise.all([
    listarAcuerdos(sesion.uid),
    listarRegistrosDelUsuario(sesion.uid),
    listarContrapartes(sesion.uid),
  ]);
  const nombreCliente = new Map(contrapartes.map((c) => [c.id, c.nombre]));
  const porAcuerdo = new Map<string, ServiceEntry[]>();
  for (const r of registros) porAcuerdo.set(r.agreementId, [...(porAcuerdo.get(r.agreementId) ?? []), r]);
  const hoy = hoyEnChile();

  return (
    <Stack gap={4}>
      <Text>Registra lo que trabajas, tu cliente lo confirma y recién ahí boleteas.</Text>
      <Stack direction="horizontal" gap={3} wrap="wrap">
        <Button label="Nuevo acuerdo" variant="primary" size="lg" href="/honorarios/nuevo" />
      </Stack>
      {acuerdos.length === 0 ? (
        <EmptyState
          title="Todavía no tienes acuerdos"
          description="Crea uno en 30 segundos: cliente, servicio, tarifa y período."
          headingLevel={2}
        />
      ) : (
        <List hasDividers header={<Heading level={2}>Tus acuerdos</Heading>}>
          {acuerdos.map((a) => {
            const r = resumenAcuerdo(a, porAcuerdo.get(a.id) ?? [], hoy);
            const pendientes = r.porConfirmar > 0;
            return (
              <ListItem
                key={a.id}
                href={`/honorarios/${a.id}`}
                align="first-line"
                label={a.servicio}
                description={
                  <Stack gap={1}>
                    <Text type="supporting">
                      {nombreCliente.get(a.clienteId) ?? "Cliente"} · {textoTarifa(a.tarifa)}
                    </Text>
                    <Text type="supporting" hasTabularNumbers>
                      {formatearCantidad(r.unidad, r.confirmado)} confirmados · {formatearCantidad(r.unidad, r.porConfirmar)} por confirmar
                    </Text>
                    <Text type="supporting" hasTabularNumbers>
                      Bruto {formatearClp(r.brutoEstimado)} ·{" "}
                      {r.clienteRetiene ? `retiene ${formatearClp(r.retencion)}` : `aparta ${formatearClp(r.montoAApartar)} (no te retienen)`}
                    </Text>
                  </Stack>
                }
                endContent={
                  a.estado !== "activo" ? (
                    <Token label={a.estado === "cerrado" ? "Cerrado" : a.estado === "cancelado" ? "Cancelado" : "Borrador"} color="gray" size="sm" />
                  ) : pendientes ? (
                    <Token label="● Por confirmar" color="blue" size="sm" />
                  ) : (
                    <Token label="✓ Al día" color="green" size="sm" />
                  )
                }
              />
            );
          })}
        </List>
      )}
      {esPyme ? <AvisoLaboral /> : null}
    </Stack>
  );
}
