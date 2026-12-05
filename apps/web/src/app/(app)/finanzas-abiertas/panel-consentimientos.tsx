"use client";

import { useState, useTransition } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Stack } from "@astryxdesign/core/Stack";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { revocarConsentimiento, type ResultadoConsentimiento } from "@/lib/data/finanzas-abiertas/acciones";
import { ETIQUETAS_ESTADO, type EstadoConsentimiento } from "@/lib/data/finanzas-abiertas/vigencia";

/** Fila del panel NCG 569, ya formateada en el servidor. */
export interface FilaConsentimiento extends Record<string, unknown> {
  id: string;
  institucion: string;
  finalidad: string;
  datos: string;
  fecha: string;
  plazo: string;
  estado: EstadoConsentimiento;
  revocadoEl: string | null;
  otorgadoPor: string;
  revocable: boolean;
}

const COLOR_ESTADO: Record<EstadoConsentimiento, "green" | "yellow" | "gray" | "orange" | "red"> = {
  autorizado: "green",
  pendiente: "yellow",
  rechazado: "gray",
  expirado: "orange",
  revocado: "red",
};

export function PanelConsentimientos({ filas }: { filas: FilaConsentimiento[] }) {
  const [porRevocar, setPorRevocar] = useState<FilaConsentimiento | null>(null);
  const [resultado, setResultado] = useState<ResultadoConsentimiento | null>(null);
  const [revocando, iniciar] = useTransition();

  function confirmarRevocar() {
    const fila = porRevocar;
    if (!fila) return;
    iniciar(async () => {
      const r = await revocarConsentimiento(fila.id);
      setResultado(r);
      setPorRevocar(null);
    });
  }

  const columnas: TableColumn<FilaConsentimiento>[] = [
    { key: "institucion", header: "Institución" },
    { key: "finalidad", header: "Finalidad" },
    { key: "datos", header: "Datos" },
    { key: "fecha", header: "Fecha", renderCell: (f) => <Text className="k-num">{f.fecha}</Text> },
    { key: "plazo", header: "Plazo", renderCell: (f) => <Text className="k-num">{f.plazo}</Text> },
    {
      key: "estado",
      header: "Estado",
      renderCell: (f) => (
        <Stack gap={1}>
          <Token label={ETIQUETAS_ESTADO[f.estado]} color={COLOR_ESTADO[f.estado]} size="sm" />
          {f.revocadoEl ? (
            <Text type="supporting" className="k-num">
              el {f.revocadoEl}
            </Text>
          ) : null}
        </Stack>
      ),
    },
    { key: "otorgadoPor", header: "Quién lo dio" },
    {
      key: "accion",
      header: "Acción",
      renderCell: (f) =>
        f.revocable ? (
          <Button
            label="Revocar"
            aria-label={`Revocar el consentimiento del ${f.fecha} con ${f.institucion}`}
            variant="secondary"
            size="sm"
            onClick={() => setPorRevocar(f)}
          />
        ) : (
          <Text color="secondary">—</Text>
        ),
    },
  ];

  return (
    <Stack gap={4}>
      {resultado ? <Banner role="status" status={resultado.ok ? "success" : "error"} title={resultado.mensaje} /> : null}
      <Table
        data={filas}
        columns={columnas}
        idKey="id"
        density="compact"
        emptyState={
          <EmptyState
            title="Todavía no has respondido ninguna solicitud"
            description="Cuando autorices o rechaces el acceso a tus datos, queda registrado acá."
            headingLevel={3}
            isCompact
          />
        }
      />
      <AlertDialog
        isOpen={porRevocar !== null}
        onOpenChange={(abierto) => {
          if (!abierto && !revocando) setPorRevocar(null);
        }}
        title="¿Revocar este acceso?"
        description="kuadrAI dejará de leer estos datos de inmediato. Puedes volver a autorizar cuando quieras."
        actionLabel="Sí, revocar"
        cancelLabel="Cancelar"
        isActionLoading={revocando}
        onAction={confirmarRevocar}
      />
    </Stack>
  );
}
