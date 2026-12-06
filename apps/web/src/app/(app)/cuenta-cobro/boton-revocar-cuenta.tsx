"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { revocarCuentaCobro } from "@/lib/data/cuenta-cobro/acciones";
import { MENSAJES_CUENTA_COBRO, type EstadoCuentaCobro } from "@/lib/data/cuenta-cobro/esquemas";

/** Dar de baja la cuenta: no se reciben más pagos en ella. Pide confirmar con un segundo clic. */
export function BotonRevocarCuenta({ cuentaId }: { cuentaId: string }) {
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<EstadoCuentaCobro | null>(null);
  const [revocando, iniciar] = useTransition();

  function revocar() {
    iniciar(async () => {
      try {
        setResultado(await revocarCuentaCobro({ cuentaId }));
      } catch {
        setResultado({ estado: "error", mensaje: MENSAJES_CUENTA_COBRO.errorRevocar });
      } finally {
        setConfirmando(false);
      }
    });
  }

  return (
    <Stack gap={2} hAlign="start">
      {confirmando ? (
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Button label="Sí, dar de baja" variant="destructive" size="sm" isLoading={revocando} onClick={revocar} />
          <Button label="Cancelar" variant="ghost" size="sm" onClick={() => setConfirmando(false)} />
        </Stack>
      ) : (
        <Button label="Dar de baja" variant="secondary" size="sm" onClick={() => setConfirmando(true)} />
      )}
      {resultado && (resultado.estado === "ok" || resultado.estado === "error") ? (
        <Banner role="status" status={resultado.estado === "ok" ? "success" : "error"} title={resultado.mensaje} collapsible={false} />
      ) : null}
    </Stack>
  );
}
