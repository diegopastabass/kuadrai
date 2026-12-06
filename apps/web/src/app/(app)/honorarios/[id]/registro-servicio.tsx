"use client";

import { startTransition, useActionState, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Heading } from "@astryxdesign/core/Heading";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Stack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { registrarServicio } from "@/lib/data/honorarios/acciones";
import { ESTADO_INICIAL } from "@/lib/data/honorarios/esquemas";
import { comoIso } from "../_componentes/formato";

export interface AcuerdoParaRegistro {
  id: string;
  unidad: "dia" | "hora" | "proyecto";
  desde: string;
  hasta: string;
  permiteMedioDia: boolean;
  permiteHorasExtra: boolean;
}

/** Hoy dentro del período: si el período ya terminó, su último día; si no empieza, el primero. */
function fechaInicial(hoy: string, desde: string, hasta: string): string {
  if (hoy < desde) return desde;
  if (hoy > hasta) return hasta;
  return hoy;
}

/**
 * Registro rápido desde el celular: elegir el día y un botón grande.
 * El calendario no deja elegir días futuros; el servidor valida todo de nuevo (período, futuro, hábiles, medio día, duplicados, solapes).
 */
export function RegistroServicio({ acuerdo, hoy }: { acuerdo: AcuerdoParaRegistro; hoy: string }) {
  const [estado, accion, pendiente] = useActionState(registrarServicio, ESTADO_INICIAL);
  const [fecha, setFecha] = useState(fechaInicial(hoy, acuerdo.desde, acuerdo.hasta));
  const [horas, setHoras] = useState<number | null>(acuerdo.unidad === "hora" ? 1 : null);
  const [hito, setHito] = useState("");
  const [nota, setNota] = useState("");
  const [errorLocal, setErrorLocal] = useState<string | null>(null);

  function registrar(cantidad: number | null) {
    if (!fecha) return setErrorLocal("Elige el día que trabajaste.");
    if (cantidad === null || cantidad <= 0) return setErrorLocal("Escribe cuántas horas trabajaste.");
    if (acuerdo.unidad === "proyecto" && !hito.trim()) return setErrorLocal("Escribe qué hito o entregable completaste.");
    setErrorLocal(null);
    startTransition(() =>
      accion({
        agreementId: acuerdo.id,
        fecha,
        cantidad,
        ...(acuerdo.unidad === "proyecto" ? { hito: hito.trim() } : {}),
        ...(nota.trim() ? { nota: nota.trim() } : {}),
      }),
    );
  }

  const errores = errorLocal ? [errorLocal] : estado.estado === "error" ? [...estado.errores, ...Object.values(estado.porCampo ?? {})] : [];
  const titulo = acuerdo.unidad === "proyecto" ? "Registrar un hito" : acuerdo.unidad === "hora" ? "Registrar horas" : "Registrar un día";

  return (
    <Stack as="section" gap={4} hAlign="stretch" aria-label={titulo}>
      <Heading level={2}>{titulo}</Heading>
      {errores.length > 0 ? (
        <Banner
          status="error"
          role="alert"
          title={errores.length === 1 ? errores[0] : "No pudimos registrarlo:"}
          description={errores.length > 1 ? errores.join(" ") : undefined}
          collapsible={false}
        />
      ) : estado.estado === "ok" ? (
        <Banner status="success" role="status" title={estado.mensaje} collapsible={false} />
      ) : null}

      <DateInput
        label="Día trabajado"
        value={comoIso(fecha)}
        min={comoIso(acuerdo.desde)}
        max={comoIso(acuerdo.hasta < hoy ? acuerdo.hasta : hoy)}
        onChange={(v) => setFecha(v ?? "")}
        size="lg"
        format="date_weekday"
        weekStartsOn="mon"
        isRequired
      />

      {acuerdo.unidad === "hora" ? (
        <NumberInput
          label="Horas"
          description={acuerdo.permiteHorasExtra ? "En tramos de 15 minutos, por ejemplo 1,5." : "Hasta 8 horas por día, en tramos de 15 minutos."}
          value={horas}
          onChange={setHoras}
          min={0.25}
          max={acuerdo.permiteHorasExtra ? 24 : 8}
          step={0.25}
          size="lg"
          units="h"
          isRequired
        />
      ) : null}

      {acuerdo.unidad === "proyecto" ? (
        <TextInput label="Hito o entregable" placeholder="Ej.: Maqueta aprobada" value={hito} onChange={setHito} size="lg" isRequired />
      ) : null}

      <TextInput label="Nota" description="Opcional. Tu cliente la verá en el link de confirmación: no pongas datos bancarios ni claves." value={nota} onChange={setNota} isOptional />

      {acuerdo.unidad === "dia" ? (
        <Stack direction="horizontal" gap={3} wrap="wrap">
          <Button label="Registrar día completo" variant="primary" size="lg" isLoading={pendiente} onClick={() => registrar(1)} />
          {acuerdo.permiteMedioDia ? (
            <Button label="Registrar medio día" variant="secondary" size="lg" isLoading={pendiente} onClick={() => registrar(0.5)} />
          ) : null}
        </Stack>
      ) : acuerdo.unidad === "hora" ? (
        <Button label="Registrar horas" variant="primary" size="lg" isLoading={pendiente} onClick={() => registrar(horas)} />
      ) : (
        <Button label="Registrar hito" variant="primary" size="lg" isLoading={pendiente} onClick={() => registrar(1)} />
      )}
    </Stack>
  );
}
