"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { revocarCuentaCobro } from "@/lib/data/cuenta-cobro/acciones";
import { MENSAJES_CUENTA_COBRO, type EstadoCuentaCobro } from "@/lib/data/cuenta-cobro/esquemas";

/**
 * Dar de baja la cuenta: no se reciben más pagos en ella. Pide confirmar con un
 * segundo clic que nombra la cuenta (banco y últimos 4), para que no sea un accidente.
 */
export function BotonRevocarCuenta({ cuentaId, descripcion }: { cuentaId: string; descripcion: string }) {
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
    <Stack gap={3} hAlign="stretch">
      {confirmando ? (
        <Banner
          status="warning"
          role="alert"
          title={`¿Dar de baja ${descripcion}?`}
          description="No recibirás pagos hasta que registres otra cuenta."
          collapsible={false}
        >
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <Button label="Sí, dar de baja" variant="destructive" isLoading={revocando} onClick={revocar} />
            <Button label="Cancelar" variant="secondary" isDisabled={revocando} onClick={() => setConfirmando(false)} />
          </Stack>
        </Banner>
      ) : (
        <Stack direction="horizontal" gap={3} wrap="wrap" vAlign="center">
          <Button label="Dar de baja" variant="secondary" onClick={() => setConfirmando(true)} />
          <Text type="supporting">Dejas de recibir pagos en esta cuenta.</Text>
        </Stack>
      )}
      {resultado && (resultado.estado === "ok" || resultado.estado === "error") ? (
        <Banner
          role={resultado.estado === "ok" ? "status" : "alert"}
          status={resultado.estado === "ok" ? "success" : "error"}
          title={resultado.mensaje}
          collapsible={false}
        />
      ) : null}
    </Stack>
  );
}
