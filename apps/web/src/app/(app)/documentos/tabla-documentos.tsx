"use client";

import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Stack } from "@astryxdesign/core/Stack";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { FilaDocumento } from "@/lib/data/documentos/presentacion";

const columnas: TableColumn<FilaDocumento>[] = [
  { key: "fecha", header: "Fecha", renderCell: (f) => <Text hasTabularNumbers className="k-num">{f.fecha}</Text> },
  { key: "tipo", header: "Tipo" },
  { key: "folio", header: "Folio", renderCell: (f) => <Text hasTabularNumbers className="k-num">{f.folio}</Text> },
  {
    key: "contraparte",
    header: "Contraparte",
    renderCell: (f) => (
      <Stack gap={1}>
        <Text>{f.contraparte}</Text>
        {f.detalleMoneda ? (
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {f.detalleMoneda}
          </Text>
        ) : null}
        {f.avisos.map((a) => (
          <Text key={a} type="supporting" weight="medium">
            {`Aviso: ${a}`}
          </Text>
        ))}
      </Stack>
    ),
  },
  { key: "direccion", header: "Dirección" },
  {
    key: "origen",
    header: "Origen",
    renderCell: (f) => <Token label={f.origen} color={f.esDemo ? "purple" : "blue"} size="sm" />,
  },
  {
    key: "total",
    header: "Total",
    align: "end",
    renderCell: (f) => (
      <Text hasTabularNumbers className="k-num">
        {f.total}
      </Text>
    ),
  },
  { key: "estado", header: "Estado de pago", renderCell: (f) => <Token label={f.estado} color={f.colorEstado} size="sm" /> },
];

export interface TablaDocumentosProps {
  /** Filas ya formateadas en el servidor (montos con `formatearClp`). */
  filas: FilaDocumento[];
  vacio: { titulo: string; descripcion: string };
}

export function TablaDocumentos({ filas, vacio }: TablaDocumentosProps) {
  return (
    <Table
      data={filas}
      columns={columnas}
      idKey="id"
      hasHover
      verticalAlign="top"
      emptyState={<EmptyState title={vacio.titulo} description={vacio.descripcion} headingLevel={3} isCompact />}
    />
  );
}
