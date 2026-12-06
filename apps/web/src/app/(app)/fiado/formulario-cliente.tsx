"use client";

import { useActionState, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { crearClienteFiado, type ResultadoFiado } from "@/lib/data/fiado/acciones";

/** Alta de un cliente en la libreta, con tope opcional. El servidor valida todo de nuevo. */
export function FormularioCliente() {
  const [estado, accion, enviando] = useActionState<ResultadoFiado | null, FormData>(crearClienteFiado, null);
  return (
    <Stack gap={4} hAlign="stretch">
      {estado?.ok === false && estado.mensaje ? <Banner status="error" title={estado.mensaje} collapsible={false} /> : null}
      {estado?.ok && estado.mensaje ? <Banner status="success" title={estado.mensaje} collapsible={false} /> : null}
      <form action={accion}>
        <Campos key={estado?.ok ? estado.mensaje : "nuevo"} estado={estado} enviando={enviando} />
      </form>
    </Stack>
  );
}

function Campos({ estado, enviando }: { estado: ResultadoFiado | null; enviando: boolean }) {
  const [nombre, setNombre] = useState("");
  const [tope, setTope] = useState("");
  const errores = estado?.ok === false ? estado.errores : undefined;
  const error = (m?: string) => (m ? { type: "error" as const, message: m } : undefined);
  return (
    <Stack gap={4} hAlign="stretch">
      <Stack direction="horizontal" gap={4} wrap="wrap">
        <TextInput
          label="Nombre del cliente"
          description="Como lo reconoces tú. No pedimos RUT ni teléfono."
          htmlName="nombre"
          placeholder="Don Pepe"
          value={nombre}
          onChange={setNombre}
          status={error(errores?.nombre)}
          isReadOnly={enviando}
          isRequired
        />
        <TextInput
          label="Tope de fiado (CLP)"
          description="Opcional. No te dejamos anotar más que esto."
          htmlName="tope"
          inputMode="numeric"
          placeholder="30.000"
          value={tope}
          onChange={setTope}
          status={error(errores?.tope)}
          isReadOnly={enviando}
          isOptional
        />
      </Stack>
      <Stack hAlign="start">
        <Button type="submit" label="Agregar cliente" variant="primary" isLoading={enviando} />
      </Stack>
    </Stack>
  );
}
