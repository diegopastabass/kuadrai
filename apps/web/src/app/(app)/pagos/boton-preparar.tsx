"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { prepararPagos, type ResultadoPagos } from "@/lib/data/pagos/acciones";

/** "Revisar cobros recibidos": prepara y verifica cada cobro; no paga nada. */
export function BotonPreparar() {
  const [resultado, setResultado] = useState<ResultadoPagos | null>(null);
  const [revisando, iniciar] = useTransition();

  function revisar() {
    iniciar(async () => {
      try {
        setResultado(await prepararPagos());
      } catch {
        setResultado({ ok: false, mensaje: "No pudimos revisar tus cobros. Intenta de nuevo en unos minutos." });
      }
    });
  }

  return (
    <Stack gap={3} hAlign="start">
      <Button label="Revisar cobros recibidos" variant="primary" isLoading={revisando} onClick={revisar} />
      {resultado ? <Banner role="status" status={resultado.ok ? "info" : "error"} title={resultado.mensaje} collapsible={false} /> : null}
    </Stack>
  );
}
