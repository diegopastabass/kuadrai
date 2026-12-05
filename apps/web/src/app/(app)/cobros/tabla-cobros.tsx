"use client";

import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Stack } from "@astryxdesign/core/Stack";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { EstadoCobroBadge, type EstadoCobro } from "@/components/brand/EstadoCobroBadge";
import { actualizarEstadoCobro, simularPagoDemo } from "@/lib/data/cobros/acciones";
import { AccionesLink } from "./link-cobro";

export interface FilaCobro extends Record<string, unknown> {
  id: string;
  referencia: string;
  asunto: string;
  /** Ya formateado en el servidor con `formatearClp`. */
  montoClp: string;
  estado: EstadoCobro;
  url?: string;
  /** Solo con el proveedor mock y si el cobro espera el pago. */
  puedeSimular: boolean;
  /** Cobro en curso: se puede reconsultar a mano ("Actualizar estado"). */
  puedeActualizar: boolean;
  /** Una notificación de pago quedó sin reconsultar (enfriamiento). */
  verificando: boolean;
}

const columnas: TableColumn<FilaCobro>[] = [
  {
    key: "referencia",
    header: "Referencia",
    renderCell: (fila) => (
      <Text hasTabularNumbers type="code">
        {fila.referencia}
      </Text>
    ),
  },
  { key: "asunto", header: "Asunto" },
  {
    key: "montoClp",
    header: "Monto",
    align: "end",
    renderCell: (fila) => <Text className="k-num">{fila.montoClp}</Text>,
  },
  {
    key: "estado",
    header: "Estado",
    renderCell: (fila) => (
      <Stack gap={1}>
        <EstadoCobroBadge estado={fila.estado} />
        {fila.verificando ? (
          <Text type="supporting" color="secondary">
            Verificando pago…
          </Text>
        ) : null}
      </Stack>
    ),
  },
  {
    key: "url",
    header: "Link de cobro",
    renderCell: (fila) => (
      <Stack gap={2}>
        {fila.url ? <AccionesLink url={fila.url} tamano="sm" /> : <Text color="secondary">Sin link</Text>}
        {fila.puedeActualizar ? (
          <form action={actualizarEstadoCobro}>
            <input type="hidden" name="cobroId" value={fila.id} />
            <Button type="submit" label="Actualizar estado" size="sm" variant="ghost" tooltip="Vuelve a consultar el pago en Payku" />
          </form>
        ) : null}
        {fila.puedeSimular ? (
          <form action={simularPagoDemo}>
            <input type="hidden" name="cobroId" value={fila.id} />
            <Button type="submit" label="Simular pago (demo)" size="sm" variant="ghost" tooltip="Solo en modo demo, sin Payku" />
          </form>
        ) : null}
      </Stack>
    ),
  },
];

/** Cobros del usuario con estado (ícono + etiqueta) y monto en `.k-num`. */
export function TablaCobros({ cobros }: { cobros: FilaCobro[] }) {
  return (
    <Table
      data={cobros}
      columns={columnas}
      idKey="id"
      hasHover
      verticalAlign="top"
      emptyState={
        <EmptyState
          title="Todavía no tienes cobros"
          description="Cuando crees tu primer link de cobro, aparece acá con su estado."
          headingLevel={3}
          isCompact
        />
      }
    />
  );
}
