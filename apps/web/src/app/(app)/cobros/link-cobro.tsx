"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";

/** Solo enlaces https (defensa contra `javascript:` aunque el esquema ya lo exige). */
export function esUrlSegura(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Botones "Copiar link" y "Abrir checkout" de un link de cobro. */
export function AccionesLink({ url, tamano = "md" }: { url: string; tamano?: "sm" | "md" }) {
  const [copiado, setCopiado] = useState(false);
  if (!esUrlSegura(url)) return null;

  async function copiar() {
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setCopiado(false);
    }
  }

  return (
    <Stack direction="horizontal" gap={2} wrap="wrap">
      <Button label={copiado ? "Copiado" : "Copiar link"} size={tamano} clickAction={copiar} />
      <Button label="Abrir checkout" size={tamano} variant="ghost" href={url} target="_blank" rel="noopener noreferrer" />
    </Stack>
  );
}

/**
 * Link de cobro recién creado: visible, copiable y con botón al checkout.
 * TODO(QR): mostrar el QR del link cuando el líder apruebe una dependencia (no se agregan aquí).
 */
export function LinkCobro({ url, referencia }: { url: string; referencia: string }) {
  if (!esUrlSegura(url)) return null;
  return (
    <Stack gap={3}>
      <TextInput
        label={`Link de cobro ${referencia}`}
        description="Mándaselo a tu cliente: paga en Payku desde su banco o tarjeta."
        value={url}
        isReadOnly
        width="100%"
      />
      <AccionesLink url={url} />
    </Stack>
  );
}
