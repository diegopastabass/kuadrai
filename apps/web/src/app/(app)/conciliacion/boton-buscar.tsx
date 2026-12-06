"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { buscarCoincidencias } from "@/lib/data/conciliacion/acciones";
import type { ResultadoConciliacion } from "@/lib/data/conciliacion/esquemas";

/** "Buscar coincidencias": la conciliación corre solo cuando la persona la pide. */
export function BotonBuscar() {
  const [resultado, setResultado] = useState<ResultadoConciliacion | null>(null);
  const [buscando, iniciar] = useTransition();

  function buscar() {
    iniciar(async () => {
      try {
        setResultado(await buscarCoincidencias());
      } catch {
        setResultado({ ok: false, mensaje: "No pudimos revisar tus movimientos. Intenta de nuevo en unos minutos." });
      }
    });
  }

  return (
    <Stack gap={3} hAlign="start">
      <Button label="Buscar coincidencias" variant="primary" isLoading={buscando} onClick={buscar} />
      {resultado ? <Banner role="status" status={resultado.ok ? "info" : "error"} title={resultado.mensaje} /> : null}
    </Stack>
  );
}
