"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { revocarMandato } from "@/lib/data/mandatos/acciones";
import type { EstadoAccionMandato } from "@/lib/data/mandatos/esquemas";

/** Revocar un mandato: corta al tiro lo que kuadrAI puede preparar con él. Pide confirmar con un segundo clic. */
export function BotonRevocar({ mandatoId }: { mandatoId: string }) {
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<EstadoAccionMandato | null>(null);
  const [revocando, iniciar] = useTransition();

  function revocar() {
    iniciar(async () => {
      try {
        setResultado(await revocarMandato({ mandatoId }));
      } catch {
        setResultado({ estado: "error", mensaje: "No pudimos revocar el mandato. Intenta de nuevo." });
      } finally {
        setConfirmando(false);
      }
    });
  }

  return (
    <Stack gap={2} hAlign="start">
      {confirmando ? (
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Button label="Sí, revocar" variant="destructive" size="sm" isLoading={revocando} onClick={revocar} />
          <Button label="Cancelar" variant="ghost" size="sm" onClick={() => setConfirmando(false)} />
        </Stack>
      ) : (
        <Button label="Revocar" variant="secondary" size="sm" onClick={() => setConfirmando(true)} />
      )}
      {resultado && resultado.estado !== "inicial" ? (
        <Banner role="status" status={resultado.estado === "ok" ? "success" : "error"} title={resultado.mensaje} collapsible={false} />
      ) : null}
    </Stack>
  );
}
