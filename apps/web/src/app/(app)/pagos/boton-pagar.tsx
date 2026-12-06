"use client";

import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";

/** Solo enlaces https (defensa en profundidad: el esquema del cobro ya lo exige). */
function esUrlSegura(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * "Pagar en Payku": abre el checkout del freelancer en una pestaña nueva. La
 * persona paga desde su banco o tarjeta; kuadrAI no ejecuta el pago.
 */
export function BotonPagar({ url }: { url: string }) {
  if (!esUrlSegura(url)) return null;
  return <Button label="Pagar en Payku" variant="primary" icon={<Icon icon="externalLink" />} href={url} target="_blank" rel="noopener noreferrer" />;
}
