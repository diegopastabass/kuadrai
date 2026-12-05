"use client";

import { startTransition, useActionState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { eliminarRegistro } from "@/lib/data/honorarios/acciones";
import { ESTADO_INICIAL } from "@/lib/data/honorarios/esquemas";
import { fechaLegible } from "@/lib/data/honorarios/reglas";

/** Elimina un registro aún no enviado. El servidor vuelve a exigir estado "registrado". */
export function BotonEliminar({ agreementId, entryId, fecha }: { agreementId: string; entryId: string; fecha: string }) {
  const [estado, accion, pendiente] = useActionState(eliminarRegistro, ESTADO_INICIAL);
  return (
    <Stack gap={1} hAlign="end">
      <Button
        label={`Eliminar el registro del ${fechaLegible(fecha)}`}
        variant="ghost"
        size="sm"
        isLoading={pendiente}
        onClick={() => startTransition(() => accion({ agreementId, entryId }))}
      >
        Eliminar
      </Button>
      {estado.estado === "error" ? (
        <Text type="supporting" role="alert">
          {estado.errores[0]}
        </Text>
      ) : null}
    </Stack>
  );
}
