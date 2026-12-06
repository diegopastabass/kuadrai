"use client";

import { startTransition, useActionState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { cruzarBoletaAccion } from "@/lib/data/honorarios/acciones-cruce";
import { ESTADO_INICIAL } from "@/lib/data/honorarios/esquemas";

/** Cruza (o vuelve a cruzar) una boleta con lo confirmado. Sin acuerdo, la vincula solo si es inequívoco. */
export function BotonCruzar({ receiptId, folio, vincular }: { receiptId: string; folio: string; vincular: boolean }) {
  const [estado, accion, pendiente] = useActionState(cruzarBoletaAccion, ESTADO_INICIAL);
  return (
    <Stack gap={1} hAlign="end">
      <Button
        label={vincular ? "Cruzar y vincular" : "Cruzar boleta"}
        aria-label={`${vincular ? "Cruzar y vincular" : "Cruzar"} la boleta folio ${folio}`}
        variant="secondary"
        size="sm"
        isLoading={pendiente}
        onClick={() => startTransition(() => accion({ receiptId }))}
      />
      {estado.estado === "error" ? (
        <Text type="supporting" role="alert">
          {estado.errores[0]}
        </Text>
      ) : estado.estado === "ok" ? (
        <Text type="supporting" role="status">
          {estado.mensaje}
        </Text>
      ) : null}
    </Stack>
  );
}
