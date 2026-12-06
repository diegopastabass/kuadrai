"use client";

import { startTransition, useActionState, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxList, CheckboxListItem } from "@astryxdesign/core/CheckboxList";
import { Heading } from "@astryxdesign/core/Heading";
import { useClipboard } from "@astryxdesign/core/hooks";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { formatearClp, type Clp } from "@kuadrai/shared";
import { enviarAlCliente } from "@/lib/data/confirmaciones/acciones";
import { ENVIO_INICIAL, MAX_REGISTROS_POR_LINK } from "@/lib/data/confirmaciones/esquemas";
import { fechaLegible, formatearCantidad } from "@/lib/data/honorarios/reglas";

export interface RegistroEnviable {
  id: string;
  fecha: string;
  cantidad: number;
  estado: "registrado" | "enviado";
  monto: Clp | null;
  hito?: string;
}

/**
 * "Enviar al cliente": elige los días y genera un link de un solo uso para que tu
 * cliente confirme sin crear cuenta. kuadrAI no manda mensajes: tú copias el link.
 * Reenviar un día que espera confirmación anula el link anterior.
 */
export function EnviarCliente({ agreementId, unidad, registros }: { agreementId: string; unidad: "dia" | "hora" | "proyecto"; registros: RegistroEnviable[] }) {
  const [estado, accion, pendiente] = useActionState(enviarAlCliente, ENVIO_INICIAL);
  const [elegidos, setElegidos] = useState<string[]>(() => registros.filter((r) => r.estado === "registrado").map((r) => r.id));
  const [errorLocal, setErrorLocal] = useState<string | null>(null);
  const { copy, isCopied } = useClipboard({ announce: "Link copiado" });

  function enviar() {
    if (elegidos.length === 0) return setErrorLocal("Elige al menos un día para enviar.");
    if (elegidos.length > MAX_REGISTROS_POR_LINK) return setErrorLocal(`Puedes enviar hasta ${MAX_REGISTROS_POR_LINK} registros por link.`);
    setErrorLocal(null);
    startTransition(() => accion({ agreementId, entryIds: elegidos }));
  }

  // El link absoluto se arma solo en el navegador, después de que el servidor responde.
  const enlace = estado.estado === "ok" && typeof window !== "undefined" ? `${window.location.origin}${estado.enlace}` : null;
  const errores = errorLocal ? [errorLocal] : estado.estado === "error" ? estado.errores : [];

  return (
    <Stack as="section" gap={4} hAlign="stretch" aria-labelledby="titulo-enviar">
      <Stack gap={1}>
        <Heading level={2} id="titulo-enviar">
          Enviar a tu cliente
        </Heading>
        <Text type="supporting">Tu cliente confirma o comenta desde el celular, sin crear cuenta. El link sirve una sola vez y vence en 7 días.</Text>
      </Stack>

      {errores.length > 0 ? <Banner status="error" role="alert" title={errores[0]} collapsible={false} /> : null}

      {enlace && estado.estado === "ok" ? (
        <Stack gap={2}>
          <Banner status="success" role="status" title={estado.mensaje} collapsible={false} />
          <TextInput label="Link para tu cliente" value={enlace} isReadOnly description="Compártelo tú por WhatsApp o correo. No lo publiques: quien lo tenga puede responder." />
          <Stack direction="horizontal" hAlign="start">
            <Button label={isCopied ? "Copiado" : "Copiar link"} variant="primary" onClick={() => void copy(enlace)} />
          </Stack>
        </Stack>
      ) : null}

      {registros.length === 0 ? (
        <Text color="secondary">No tienes días registrados pendientes de enviar.</Text>
      ) : (
        <>
          <CheckboxList label="Días a enviar" value={elegidos} onChange={setElegidos} hasDividers density="compact">
            {registros.map((r) => (
              <CheckboxListItem
                key={r.id}
                value={r.id}
                label={<Text hasTabularNumbers className="k-num">{fechaLegible(r.fecha)}</Text>}
                aria-label={`${fechaLegible(r.fecha)}, ${formatearCantidad(unidad, r.cantidad)}`}
                description={
                  <Text type="supporting">
                    {[formatearCantidad(unidad, r.cantidad), r.hito, r.estado === "enviado" ? "esperando confirmación: se reenvía con un link nuevo" : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                }
                endContent={r.monto !== null ? <Text hasTabularNumbers className="k-num">{formatearClp(r.monto)}</Text> : null}
              />
            ))}
          </CheckboxList>
          <Stack direction="horizontal" hAlign="start">
            <Button label="Generar link para mi cliente" variant="primary" size="lg" isLoading={pendiente} onClick={enviar} />
          </Stack>
        </>
      )}
    </Stack>
  );
}
