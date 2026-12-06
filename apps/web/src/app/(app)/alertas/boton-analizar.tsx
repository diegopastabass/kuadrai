"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { analizarMovimientos, type ResultadoAlerta } from "@/lib/data/alertas/acciones";

/** "Analizar mis movimientos": la revisión ocurre solo cuando la persona la pide. */
export function BotonAnalizar() {
  const [resultado, setResultado] = useState<ResultadoAlerta | null>(null);
  const [analizando, iniciar] = useTransition();

  function analizar() {
    iniciar(async () => {
      try {
        setResultado(await analizarMovimientos());
      } catch {
        setResultado({ ok: false, mensaje: "No pudimos revisar tus movimientos. Intenta de nuevo en unos minutos." });
      }
    });
  }

  return (
    <Stack gap={3} hAlign="start">
      <Button label="Analizar mis movimientos" variant="primary" isLoading={analizando} onClick={analizar} />
      {resultado ? <Banner role="status" status={resultado.ok ? "info" : "error"} title={resultado.mensaje} /> : null}
    </Stack>
  );
}
