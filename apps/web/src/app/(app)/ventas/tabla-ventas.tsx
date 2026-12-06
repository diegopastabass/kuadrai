"use client";

import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Stack } from "@astryxdesign/core/Stack";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { EstadoCobroBadge, type EstadoCobro } from "@/components/brand/EstadoCobroBadge";
import { actualizarEstadoCobro, simularPagoDemo } from "@/lib/data/cobros/acciones";
import { AccionesLink } from "../cobros/link-cobro";

export interface FilaVenta extends Record<string, unknown> {
  id: string;
  referencia: string;
  detalle: string;
  cliente: string;
  /** Ya formateado en el servidor con `formatearClp`. */
  montoClp: string;
  estado: EstadoCobro;
  url?: string;
  puedeSimular: boolean;
  puedeActualizar: boolean;
  verificando: boolean;
}

const columnas: TableColumn<FilaVenta>[] = [
  {
    key: "referencia",
    header: "Referencia",
    renderCell: (fila) => (
      <Text hasTabularNumbers type="code">
        {fila.referencia}
      </Text>
    ),
  },
  { key: "cliente", header: "Cliente" },
  { key: "detalle", header: "Venta" },
  {
    key: "montoClp",
    header: "Total",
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
    header: "Link para compartir",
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

/** Ventas por chat (cobros `venta_chat`) con estado (ícono + etiqueta) y total en `.k-num`. */
export function TablaVentas({ ventas }: { ventas: FilaVenta[] }) {
  return (
    <Table
      data={ventas}
      columns={columnas}
      idKey="id"
      hasHover
      verticalAlign="top"
      emptyState={
        <EmptyState
          title="Todavía no registras ventas por chat"
          description="Cuando confirmes tu primera venta, aparece acá con su link y su estado."
          headingLevel={3}
          isCompact
        />
      }
    />
  );
}
