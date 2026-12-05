"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { sincronizarSii, subirRcv } from "@/lib/data/documentos/acciones";
import { MAX_BYTES_RCV, MAX_FILAS_RCV, type EstadoAccionDocumentos } from "@/lib/data/documentos/tipos";

const OPCIONES_REGISTRO = [
  { value: "compras", label: "Compras (documentos que recibiste)" },
  { value: "ventas", label: "Ventas (documentos que emitiste)" },
];

function Resultado({ estado }: { estado: EstadoAccionDocumentos | null }) {
  // Región viva siempre montada para que el lector de pantalla anuncie el resultado.
  return (
    <Stack gap={2} aria-live="polite" role="status">
      {estado ? (
        <Banner status={estado.ok ? "success" : "error"} title={estado.mensaje} collapsible={false}>
          {estado.detalles && estado.detalles.length > 0 ? (
            <List listStyle="disc">
              {estado.detalles.map((d) => (
                <ListItem key={d} label={d} />
              ))}
            </List>
          ) : null}
        </Banner>
      ) : null}
    </Stack>
  );
}

export function AccionesSii() {
  const [estadoSync, accionSync, sincronizando] = useActionState(async () => sincronizarSii(), null);
  const [estadoRcv, accionRcv, subiendo] = useActionState(subirRcv, null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [registro, setRegistro] = useState<string | null>(null);
  const [errorLocal, setErrorLocal] = useState<string | null>(null);

  function enviarRcv(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!registro) return setErrorLocal("Elige si el archivo es de compras o de ventas.");
    if (!archivo) return setErrorLocal("Elige el archivo CSV.");
    setErrorLocal(null);
    const fd = new FormData();
    fd.set("registro", registro);
    fd.set("archivo", archivo);
    startTransition(() => accionRcv(fd));
  }

  return (
    <Stack direction="horizontal" gap={4} wrap="wrap" vAlign="start">
      <Card padding={6} width={360}>
        <Stack gap={3}>
          <Heading level={3}>Demo del SII</Heading>
          <Text>Trae documentos y obligaciones de ejemplo de los últimos 3 meses. Repetirlo no duplica nada.</Text>
          <form action={accionSync}>
            <Button type="submit" variant="primary" label="Sincronizar con SII (demo)" isLoading={sincronizando} />
          </form>
          <Resultado estado={estadoSync} />
        </Stack>
      </Card>

      <Card padding={6} width={480}>
        <form onSubmit={enviarRcv} aria-describedby="nota-rcv">
          <Stack gap={3}>
            <Heading level={3}>Subir tu Registro de Compras y Ventas</Heading>
            <Text id="nota-rcv">
              Descárgalo tú desde sii.cl (archivo CSV separado por punto y coma); nunca pedimos tu clave. Máximo {MAX_BYTES_RCV / 1024} KB y {MAX_FILAS_RCV} filas.
            </Text>
            <Selector
              label="¿De qué registro es el archivo?"
              placeholder="Elige compras o ventas"
              options={OPCIONES_REGISTRO}
              value={registro}
              onChange={setRegistro}
              hasClear
              isRequired
            />
            <FileInput
              label="Archivo CSV del RCV"
              accept=".csv,text/csv"
              maxSize={MAX_BYTES_RCV}
              value={archivo}
              onChange={(f) => setArchivo(Array.isArray(f) ? (f[0] ?? null) : f)}
              placeholder="Elegir archivo"
              isRequired
              {...(errorLocal ? { status: { type: "error" as const, message: errorLocal } } : {})}
            />
            <Stack hAlign="start">
              <Button type="submit" variant="secondary" label="Importar archivo" isLoading={subiendo} />
            </Stack>
            <Resultado estado={estadoRcv} />
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}
