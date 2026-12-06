"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { actualizarBolsaImpuestos } from "@/lib/data/copiloto/acciones";

type Resultado = { ok: boolean; mensaje: string };

/** Crea o actualiza la meta de la bolsa. No mueve plata: solo guarda la meta. */
export function BotonBolsa({ existe }: { existe: boolean }) {
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [guardando, iniciar] = useTransition();

  function guardar() {
    iniciar(async () => {
      try {
        setResultado(await actualizarBolsaImpuestos());
      } catch {
        setResultado({ ok: false, mensaje: "No pudimos guardar tu bolsa de impuestos. Intenta de nuevo en unos minutos." });
      }
    });
  }

  return (
    <Stack gap={3} hAlign="start">
      <Button label={existe ? "Actualizar mi meta" : "Crear mi meta de bolsa de impuestos"} variant="primary" isLoading={guardando} onClick={guardar} />
      {resultado ? <Banner role="status" status={resultado.ok ? "success" : "error"} title={resultado.mensaje} collapsible={false} /> : null}
    </Stack>
  );
}
