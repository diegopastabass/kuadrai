"use client";

import { startTransition, useActionState, useState } from "react";
import type { AlcanceOpenFinance, VigenciaConsentimiento } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxList, CheckboxListItem } from "@astryxdesign/core/CheckboxList";
import { RadioList, RadioListItem } from "@astryxdesign/core/RadioList";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  otorgarConsentimiento,
  rechazarConsentimiento,
  type ResultadoConsentimiento,
} from "@/lib/data/finanzas-abiertas/acciones";
import { FINALIDADES, INSTITUCION_MOCK, INSTITUCION_RECEPTORA, type ClaveFinalidad } from "@/lib/data/finanzas-abiertas/catalogo";
import { ETIQUETAS_ALCANCE, ETIQUETAS_VIGENCIA } from "@/lib/data/finanzas-abiertas/vigencia";

type Decision = "autorizar" | "rechazar";

interface Envio {
  decision: Decision;
  alcances: string[];
  finalidad: string;
  vigencia: string;
}

const ALCANCES = Object.keys(ETIQUETAS_ALCANCE) as AlcanceOpenFinance[];
const VIGENCIAS = Object.keys(ETIQUETAS_VIGENCIA) as VigenciaConsentimiento[];
const CLAVES_FINALIDAD = Object.keys(FINALIDADES) as ClaveFinalidad[];

/**
 * Consentimiento NCG 569 sin dark patterns: nada premarcado ni preseleccionado,
 * "Autorizar" y "No autorizar" con la misma jerarquía visual, y decir que no
 * no exige completar nada ni corta el servicio.
 */
export function FormularioConsentimiento() {
  const [alcances, setAlcances] = useState<string[]>([]);
  const [finalidad, setFinalidad] = useState("");
  const [vigencia, setVigencia] = useState("");
  const [decision, setDecision] = useState<Decision | null>(null);

  const [resultado, enviar, enviando] = useActionState(
    async (_previo: ResultadoConsentimiento | null, envio: Envio): Promise<ResultadoConsentimiento> => {
      const r =
        envio.decision === "autorizar"
          ? await otorgarConsentimiento({
              alcances: envio.alcances,
              finalidad: envio.finalidad || undefined,
              vigencia: envio.vigencia || undefined,
            })
          : await rechazarConsentimiento({ alcances: envio.alcances, finalidad: envio.finalidad || undefined });
      if (r.ok) {
        setAlcances([]);
        setFinalidad("");
        setVigencia("");
      }
      return r;
    },
    null,
  );

  function responder(d: Decision) {
    setDecision(d);
    startTransition(() => enviar({ decision: d, alcances, finalidad, vigencia }));
  }

  const errores = resultado && !resultado.ok ? resultado.errores : undefined;
  const estadoCampo = (mensaje: string | undefined) => (mensaje ? { type: "error" as const, message: mensaje } : undefined);

  return (
    <Stack gap={5}>
      <Stack gap={1}>
        <Text>
          <Text weight="semibold">Entrega los datos:</Text> {INSTITUCION_MOCK}
        </Text>
        <Text>
          <Text weight="semibold">Los recibe:</Text> {INSTITUCION_RECEPTORA}, solo para lectura. kuadrAI no mueve tu plata
          ni inicia pagos.
        </Text>
      </Stack>

      <CheckboxList
        label="Qué datos compartes"
        description="Marca solo los que necesitas. Ninguno viene marcado."
        value={alcances}
        onChange={setAlcances}
        status={estadoCampo(errores?.alcances)}
      >
        {ALCANCES.map((a) => (
          <CheckboxListItem
            key={a}
            value={a}
            label={ETIQUETAS_ALCANCE[a].categoria}
            description={<Text type="supporting">{ETIQUETAS_ALCANCE[a].explicacion}</Text>}
          />
        ))}
      </CheckboxList>

      <RadioList
        label="Para qué los usamos"
        description="Elige una finalidad. No los usamos para nada más."
        value={finalidad}
        onChange={setFinalidad}
        htmlName="finalidad"
        status={estadoCampo(errores?.finalidad)}
      >
        {CLAVES_FINALIDAD.map((f) => (
          <RadioListItem key={f} value={f} label={FINALIDADES[f]} />
        ))}
      </RadioList>

      <RadioList
        label="Por cuánto tiempo"
        description="Al terminar el plazo, el acceso se corta solo. Máximo 36 meses."
        value={vigencia}
        onChange={setVigencia}
        htmlName="vigencia"
        status={estadoCampo(errores?.vigencia)}
      >
        {VIGENCIAS.map((v) => (
          <RadioListItem key={v} value={v} label={ETIQUETAS_VIGENCIA[v]} />
        ))}
      </RadioList>

      <Text color="secondary">
        Puedes revocar este permiso en un paso cuando quieras, y kuadrAI deja de leer esos datos al instante. Si no autorizas, kuadrAI
        sigue funcionando igual con tus cartolas.
      </Text>

      {/* Misma variante y tamaño: ninguna opción se destaca sobre la otra. */}
      <Stack direction="horizontal" gap={3} wrap="wrap">
        <Button
          label="Autorizar"
          variant="secondary"
          isLoading={enviando && decision === "autorizar"}
          isDisabled={enviando && decision !== "autorizar"}
          onClick={() => responder("autorizar")}
        />
        <Button
          label="No autorizar"
          variant="secondary"
          isLoading={enviando && decision === "rechazar"}
          isDisabled={enviando && decision !== "rechazar"}
          onClick={() => responder("rechazar")}
        />
      </Stack>

      {resultado ? (
        <Banner role="status" status={resultado.ok ? "success" : "error"} title={resultado.mensaje} />
      ) : null}
    </Stack>
  );
}
