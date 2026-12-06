"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { exportarResumenAnual } from "@/lib/data/copiloto/acciones";

/**
 * Descarga el CSV del resumen anual. El CSV lo arma una Server Action
 * autenticada; aquí solo se guarda como archivo (Blob), sin pasar por terceros.
 */
export function Exportar({ anio }: { anio: number }) {
  const [error, setError] = useState<string | null>(null);
  const [generando, iniciar] = useTransition();

  function descargar() {
    setError(null);
    iniciar(async () => {
      try {
        const r = await exportarResumenAnual();
        if (!r.ok) {
          setError(r.mensaje);
          return;
        }
        const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = r.nombreArchivo;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        setError("No pudimos generar el archivo. Intenta de nuevo en unos minutos.");
      }
    });
  }

  return (
    <Stack gap={3} hAlign="start">
      <Button label={`Descargar resumen ${anio} (CSV)`} variant="secondary" isLoading={generando} onClick={descargar} />
      {error ? <Banner role="alert" status="error" title={error} collapsible={false} /> : null}
    </Stack>
  );
}
