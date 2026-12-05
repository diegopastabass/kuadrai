"use client";

import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";

/** Montos ya formateados en el servidor con `formatearClp`. Cuentas siempre enmascaradas. */
export interface FilaSaldo extends Record<string, unknown> {
  cuentaId: string;
  cuenta: string;
  tipo: string;
  disponible: string;
  contable: string;
}

export interface FilaMovimiento extends Record<string, unknown> {
  id: string;
  fecha: string;
  glosa: string;
  cuenta: string;
  monto: string;
  esAbono: boolean;
}

const columnasSaldo: TableColumn<FilaSaldo>[] = [
  { key: "cuenta", header: "Cuenta", renderCell: (f) => <Text className="k-num">{f.cuenta}</Text> },
  { key: "tipo", header: "Tipo" },
  { key: "disponible", header: "Disponible", align: "end", renderCell: (f) => <Text className="k-num">{f.disponible}</Text> },
  { key: "contable", header: "Contable", align: "end", renderCell: (f) => <Text className="k-num">{f.contable}</Text> },
];

const columnasMovimiento: TableColumn<FilaMovimiento>[] = [
  { key: "fecha", header: "Fecha", renderCell: (f) => <Text className="k-num">{f.fecha}</Text> },
  { key: "glosa", header: "Detalle" },
  { key: "cuenta", header: "Cuenta", renderCell: (f) => <Text className="k-num">{f.cuenta}</Text> },
  {
    key: "monto",
    header: "Monto",
    align: "end",
    // El signo va en el texto (no solo en el color) y se anuncia el tipo de movimiento.
    renderCell: (f) => (
      <Text className="k-num" aria-label={`${f.esAbono ? "Abono" : "Cargo"} de ${f.monto}`}>
        {f.monto}
      </Text>
    ),
  },
];

export function ResumenCuentasDemo({ saldos, movimientos }: { saldos: FilaSaldo[] | null; movimientos: FilaMovimiento[] | null }) {
  return (
    <Stack gap={6}>
      {saldos ? (
        <Stack gap={2}>
          <Heading level={3}>Saldos</Heading>
          <Table data={saldos} columns={columnasSaldo} idKey="cuentaId" density="compact" />
        </Stack>
      ) : null}
      {movimientos ? (
        <Stack gap={2}>
          <Heading level={3}>Últimos movimientos</Heading>
          <Table data={movimientos} columns={columnasMovimiento} idKey="id" density="compact" />
        </Stack>
      ) : null}
    </Stack>
  );
}
