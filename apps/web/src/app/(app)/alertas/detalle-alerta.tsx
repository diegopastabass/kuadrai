"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { Alert } from "@kuadrai/shared";
import { levantarRetencion, responderAlerta, type ResultadoAlerta } from "@/lib/data/alertas/acciones";

/** Alerta ya formateada en el servidor (sin glosa ni datos de terceros). */
export interface AlertaVista {
  id: string;
  estado: Alert["estado"];
  estadoEtiqueta: string;
  severidad: Alert["severidad"];
  resumen: string;
  monto: string | null;
  fecha: string | null;
  explicacion: string[];
  retencionActiva: boolean;
}

const COLOR_ESTADO: Record<Alert["estado"], "orange" | "green" | "red" | "gray"> = {
  abierta: "orange",
  confirmada_por_usuario: "green",
  no_reconocida: "red",
  descartada: "gray",
};

export function DetalleAlerta({ alerta }: { alerta: AlertaVista }) {
  const [resultado, setResultado] = useState<ResultadoAlerta | null>(null);
  const [habloConBanco, setHabloConBanco] = useState(false);
  const [enviando, iniciar] = useTransition();

  function ejecutar(accion: () => Promise<ResultadoAlerta>) {
    iniciar(async () => {
      try {
        setResultado(await accion());
      } catch {
        setResultado({ ok: false, mensaje: "No pudimos guardar tu respuesta. Intenta de nuevo." });
      }
    });
  }

  const titulo = alerta.monto && alerta.fecha ? `Compra de ${alerta.monto} el ${alerta.fecha}` : "Compra fuera de lo habitual";

  return (
    <Stack gap={3}>
      <Stack gap={2}>
        <Heading level={3}>
          <Text as="span" hasTabularNumbers>
            {titulo}
          </Text>
        </Heading>
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Token label={alerta.severidad === "alta" ? "Riesgo alto" : "Riesgo medio"} color={alerta.severidad === "alta" ? "red" : "orange"} size="sm" />
          <Token label={alerta.estadoEtiqueta} color={COLOR_ESTADO[alerta.estado]} size="sm" />
          {alerta.retencionActiva ? <Token label="Retención activa" color="yellow" size="sm" /> : null}
        </Stack>
      </Stack>

      <Stack gap={1}>
        <Text weight="semibold">¿Por qué parece rara?</Text>
        {alerta.explicacion.length > 0 ? (
          alerta.explicacion.map((frase) => <Text key={frase}>{frase}</Text>)
        ) : (
          <Text>{alerta.resumen}</Text>
        )}
      </Stack>

      {alerta.estado === "abierta" ? (
        <Stack gap={2}>
          <Text>¿Hiciste tú esta compra?</Text>
          {/* Misma jerarquía visual para las dos respuestas: ninguna se empuja. */}
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <Button
              label="Fui yo"
              aria-label={`Fui yo: reconozco ${titulo.toLowerCase()}`}
              variant="secondary"
              isDisabled={enviando}
              onClick={() => ejecutar(() => responderAlerta({ alertId: alerta.id, respuesta: "fui_yo" }))}
            />
            <Button
              label="No lo reconozco"
              aria-label={`No reconozco ${titulo.toLowerCase()}`}
              variant="secondary"
              isDisabled={enviando}
              onClick={() => ejecutar(() => responderAlerta({ alertId: alerta.id, respuesta: "no_lo_reconozco" }))}
            />
          </Stack>
          <Text type="supporting">
            Si fuiste tú, tus agentes vuelven a funcionar. Si no la reconoces, te mostramos cómo bloquear tu tarjeta con tu
            banco.
          </Text>
        </Stack>
      ) : null}

      {alerta.estado === "no_reconocida" && alerta.retencionActiva ? (
        <Stack gap={2} hAlign="start">
          <Text>
            Bloquea tu tarjeta o cuenta con tu banco (mira los pasos más abajo). Cuando ya hayas hablado con tu banco,
            confírmalo para levantar la retención.
          </Text>
          <CheckboxInput
            label="Ya hablé con mi banco y bloqueé la tarjeta o la cuenta"
            value={habloConBanco}
            onChange={(v) => setHabloConBanco(v)}
          />
          <Button
            label="Levantar retención"
            variant="secondary"
            isDisabled={!habloConBanco || enviando}
            isLoading={enviando}
            onClick={() => ejecutar(() => levantarRetencion({ alertId: alerta.id, confirmoContactoConBanco: true }))}
          />
        </Stack>
      ) : null}

      {resultado ? <Banner role="status" status={resultado.ok ? "success" : "error"} title={resultado.mensaje} /> : null}
    </Stack>
  );
}
