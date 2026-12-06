"use client";

import { startTransition, useActionState, useState } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { cobrarBoletaAccion } from "@/lib/data/honorarios/acciones-cobro";
import type { EstadoCobroBoleta } from "@/lib/data/honorarios/cobro-boleta-servidor";
import { ESTADO_INICIAL } from "@/lib/data/honorarios/esquemas";

const ESTADO_COBRO: Record<string, { label: string; color: "gray" | "green" | "blue" | "red" }> = {
  borrador: { label: "Borrador", color: "gray" },
  enviado: { label: "→ Enviado al cliente", color: "blue" },
  pendiente: { label: "→ Esperando pago", color: "blue" },
  pagado: { label: "✓ Pagado", color: "green" },
  conciliado: { label: "✓ Conciliado", color: "green" },
};

/**
 * "Cobrar esta boleta": con la boleta que calza, crea el link de cobro de Payku
 * por el monto de la boleta (líquido si tu cliente retiene). Tu cliente lo ve en
 * Pagos como pago preparado. Si ya tiene cobro, muestra su referencia y estado.
 */
export function CobrarBoleta({ agreementId, receiptId, folio, estado }: { agreementId: string; receiptId: string; folio: string; estado: EstadoCobroBoleta }) {
  if (estado.tipo === "cobrada") {
    const e = ESTADO_COBRO[estado.estado] ?? { label: estado.estado, color: "gray" as const };
    return (
      <Stack direction="horizontal" hAlign="start" gap={1} wrap="wrap">
        <Text type="supporting" hasTabularNumbers className="k-num">
          Cobro {estado.referencia}
        </Text>
        <Token size="sm" color={e.color} label={e.label} />
      </Stack>
    );
  }
  if (estado.tipo !== "cobrable") return null;
  return <FormularioCobrar agreementId={agreementId} receiptId={receiptId} folio={folio} monto={estado.monto} />;
}

function FormularioCobrar({ agreementId, receiptId, folio, monto }: { agreementId: string; receiptId: string; folio: string; monto: number }) {
  const [resultado, accion, pendiente] = useActionState(cobrarBoletaAccion, ESTADO_INICIAL);
  const [email, setEmail] = useState("");
  const errorEmail = resultado.estado === "error" ? resultado.porCampo?.emailPagador : undefined;

  if (resultado.estado === "ok") {
    return (
      <Text type="supporting" role="status">
        {resultado.mensaje}
      </Text>
    );
  }
  return (
    <Stack gap={2} hAlign="stretch">
      <TextInput
        label="Correo de tu cliente para el cobro"
        description="Payku le manda ahí el comprobante. Lo guardamos cifrado."
        type="email"
        inputMode="email"
        autoCapitalize="none"
        autoComplete="off"
        placeholder="ej.: pagos@empresa.cl"
        value={email}
        onChange={setEmail}
        status={errorEmail ? { type: "error", message: errorEmail } : undefined}
        isReadOnly={pendiente}
        isRequired
      />
      <Stack direction="horizontal" hAlign="start" gap={2} wrap="wrap">
        <Button
          label={`Cobrar ${formatearClp(clp(monto))}`}
          aria-label={`Cobrar la boleta folio ${folio} por ${formatearClp(clp(monto))}`}
          variant="primary"
          size="sm"
          isLoading={pendiente}
          onClick={() => startTransition(() => accion({ agreementId, receiptId, emailPagador: email }))}
        />
      </Stack>
      {resultado.estado === "error" && !errorEmail ? (
        <Text type="supporting" role="alert">
          {resultado.errores[0]}
        </Text>
      ) : null}
    </Stack>
  );
}
