"use client";

import { useState } from "react";
import { Stack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";

/** Valida un monto CLP escrito por la persona: entero positivo, sin decimales. */
function errorDeMonto(valor: string): string | null {
  const limpio = valor.replace(/\./g, "").trim();
  if (limpio === "") return "Escribe el monto del cobro.";
  if (!/^\d+$/.test(limpio)) return "Usa solo números, sin decimales ni el signo $.";
  if (Number(limpio) <= 0) return "El monto tiene que ser mayor a $0.";
  return null;
}

/** Campos de ejemplo: con label y descripción, con error de validación y deshabilitado. */
export function CamposDemo() {
  const [asunto, setAsunto] = useState("Diseño de landing, noviembre");
  const [monto, setMonto] = useState("0");
  const error = errorDeMonto(monto);

  return (
    <Stack gap={4} maxWidth={480}>
      <TextInput
        label="Asunto del cobro"
        description="Lo ve tu cliente en el link de pago."
        value={asunto}
        onChange={setAsunto}
      />
      <TextInput
        label="Monto en pesos"
        description="Sin puntos ni decimales, por ejemplo 450000."
        value={monto}
        onChange={setMonto}
        inputMode="numeric"
        status={error ? { type: "error", message: error } : undefined}
      />
      <TextInput
        label="Folio de la boleta"
        description="Se completa solo cuando el SII emite la boleta."
        value=""
        isDisabled
        disabledMessage="Disponible cuando la boleta esté emitida."
      />
    </Stack>
  );
}
