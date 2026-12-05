"use client";

import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { EstadoCobroBadge, type EstadoCobro } from "@/components/brand/EstadoCobroBadge";

export interface FilaCobro extends Record<string, unknown> {
  referencia: string;
  cliente: string;
  asunto: string;
  /** Monto ya formateado en el servidor con `formatearClp` de `@kuadrai/shared`. */
  montoClp: string;
  estado: EstadoCobro;
}

const columnas: TableColumn<FilaCobro>[] = [
  {
    key: "referencia",
    header: "Referencia",
    renderCell: (fila) => <Text hasTabularNumbers type="code">{fila.referencia}</Text>,
  },
  { key: "cliente", header: "Cliente" },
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
    renderCell: (fila) => <EstadoCobroBadge estado={fila.estado} />,
  },
];

export interface TablaCobrosProps {
  cobros: FilaCobro[];
}

/** Tabla de cobros de ejemplo: montos alineados a la derecha en JetBrains Mono con `.k-num`. */
export function TablaCobros({ cobros }: TablaCobrosProps) {
  return (
    <Table
      data={cobros}
      columns={columnas}
      idKey="referencia"
      hasHover
      emptyState={
        <EmptyState
          title="Todavía no tienes cobros"
          description="Cuando crees tu primer link de cobro, aparece acá con su estado."
          headingLevel={4}
          isCompact
        />
      }
    />
  );
}
