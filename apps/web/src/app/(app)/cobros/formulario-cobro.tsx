"use client";

import { useActionState, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { crearCobroDesdeFormulario, type ResultadoCrearCobro } from "@/lib/data/cobros/acciones";
import { LinkCobro } from "./link-cobro";

/** Formulario para crear un cobro manual (PayIn). El servidor valida todo de nuevo. */
export function FormularioCobro() {
  const [estado, accion, enviando] = useActionState<ResultadoCrearCobro | null, FormData>(crearCobroDesdeFormulario, null);
  return (
    <Stack gap={4} hAlign="stretch">
      {estado?.ok === false && estado.mensaje ? <Banner status="error" title={estado.mensaje} collapsible={false} /> : null}
      {estado?.ok && estado.cobro ? (
        <Banner status="success" title="Listo, tu link de cobro está creado" collapsible={false}>
          <LinkCobro url={estado.cobro.url} referencia={estado.cobro.referencia} />
        </Banner>
      ) : null}
      <form action={accion}>
        {/* `key` limpia los campos después de crear un cobro. */}
        <Campos key={estado?.cobro?.id ?? "nuevo"} estado={estado} enviando={enviando} />
      </form>
    </Stack>
  );
}

function Campos({ estado, enviando }: { estado: ResultadoCrearCobro | null; enviando: boolean }) {
  const [monto, setMonto] = useState("");
  const [asunto, setAsunto] = useState("");
  const [email, setEmail] = useState("");
  const errores = estado?.ok === false ? estado.errores : undefined;
  const error = (m?: string) => (m ? { type: "error" as const, message: m } : undefined);

  return (
    <Stack gap={4} hAlign="stretch">
      <TextInput
        label="Monto (CLP)"
        htmlName="monto"
        inputMode="numeric"
        placeholder="18.000"
        value={monto}
        onChange={setMonto}
        status={error(errores?.monto)}
        isReadOnly={enviando}
        isRequired
      />
      <TextInput
        label="Asunto"
        htmlName="asunto"
        placeholder="Taller de torno del sábado"
        value={asunto}
        onChange={setAsunto}
        status={error(errores?.asunto)}
        isReadOnly={enviando}
        isRequired
      />
      <TextInput
        label="Correo de tu cliente"
        description="Payku lo pide para enviarle el comprobante. Lo guardamos cifrado."
        type="email"
        htmlName="emailPagador"
        inputMode="email"
        autoCapitalize="none"
        autoComplete="off"
        placeholder="cliente@empresa.cl"
        value={email}
        onChange={setEmail}
        status={error(errores?.emailPagador)}
        isReadOnly={enviando}
        isRequired
      />
      <Stack hAlign="start">
        <Button type="submit" label="Crear link de cobro" variant="primary" isLoading={enviando} />
      </Stack>
    </Stack>
  );
}
