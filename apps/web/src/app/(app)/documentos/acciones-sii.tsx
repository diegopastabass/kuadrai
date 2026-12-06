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
import { decidirConsentimientoSii, revocarConsentimientoSii, sincronizarSii, subirRcv } from "@/lib/data/documentos/acciones";
import { ALCANCE_TEXTO, FINALIDAD_CONSENTIMIENTO_SII, INSTITUCION_SII, OPCIONES_MESES, type OrigenSii } from "@/lib/data/documentos/consentimiento";
import { MAX_BYTES_RCV, MAX_FILAS_RCV, type EstadoAccionDocumentos } from "@/lib/data/documentos/tipos";

const OPCIONES_REGISTRO = [
  { value: "compras", label: "Compras (documentos que recibiste)" },
  { value: "ventas", label: "Ventas (documentos que emitiste)" },
];

const OPCIONES_PLAZO = OPCIONES_MESES.map((m) => ({ value: String(m), label: m === 12 ? "12 meses (1 año)" : m === 24 ? "24 meses (2 años)" : m === 36 ? "36 meses (3 años, el máximo)" : `${m} meses` }));

interface ConsentimientoVista {
  vigenteHasta: string;
}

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

/**
 * Consentimiento previo a la primera importación: alcance, finalidad y plazo
 * explícitos; plazo sin preselección; "Acepto" y "No acepto" con el mismo peso visual.
 */
function FormConsentimiento({ origen }: { origen: OrigenSii }) {
  const [estado, accion, enviando] = useActionState(decidirConsentimientoSii, null);
  const [meses, setMeses] = useState<string | null>(null);
  const [errorPlazo, setErrorPlazo] = useState<string | null>(null);

  function enviar(decision: "aceptar" | "rechazar") {
    if (decision === "aceptar" && !meses) return setErrorPlazo("Elige por cuánto tiempo autorizas el acceso.");
    setErrorPlazo(null);
    const fd = new FormData();
    fd.set("origen", origen);
    fd.set("decision", decision);
    if (decision === "aceptar" && meses) fd.set("meses", meses);
    startTransition(() => accion(fd));
  }

  return (
    <Stack gap={3}>
      <Text weight="semibold">Antes de traer datos, necesitamos tu consentimiento</Text>
      <List listStyle="disc">
        <ListItem label={`Qué datos: ${ALCANCE_TEXTO}`} />
        <ListItem label={`Para qué: ${FINALIDAD_CONSENTIMIENTO_SII}`} />
        <ListItem label={`De dónde: ${INSTITUCION_SII[origen]}.`} />
        <ListItem label="Puedes revocarlo cuando quieras: al hacerlo, borramos lo importado." />
      </List>
      <Selector
        label="¿Por cuánto tiempo autorizas el acceso?"
        description="Máximo 36 meses. Al vencer, te lo volvemos a preguntar."
        placeholder="Elige un plazo"
        options={OPCIONES_PLAZO}
        value={meses}
        onChange={setMeses}
        hasClear
        {...(errorPlazo ? { status: { type: "error" as const, message: errorPlazo } } : {})}
      />
      <Stack direction="horizontal" gap={2} wrap="wrap">
        <Button variant="secondary" label="Acepto" isLoading={enviando} onClick={() => enviar("aceptar")} />
        <Button variant="secondary" label="No acepto" isDisabled={enviando} onClick={() => enviar("rechazar")} />
      </Stack>
      <Resultado estado={estado} />
    </Stack>
  );
}

/** Revocar con confirmación explícita: corta el acceso y borra lo importado de ese origen. */
/**
 * Revocar y borrar. Sin `vigenteHasta` (el consentimiento venció o una
 * revocación anterior quedó a medias) solo ofrece borrar lo que quedó importado.
 */
function RevocarConsentimiento({ origen, vigenteHasta }: { origen: OrigenSii; vigenteHasta?: string }) {
  const [estado, accion, enviando] = useActionState(revocarConsentimientoSii, null);
  const [confirmando, setConfirmando] = useState(false);

  function revocar() {
    const fd = new FormData();
    fd.set("origen", origen);
    fd.set("confirmar", "si");
    setConfirmando(false);
    startTransition(() => accion(fd));
  }

  return (
    <Stack gap={2}>
      <Text type="supporting" color="secondary">
        {vigenteHasta
          ? `Autorizaste el acceso hasta el ${vigenteHasta}.`
          : "Tu autorización ya no está vigente, pero quedan datos importados con ella. Puedes borrarlos."}
      </Text>
      {confirmando ? (
        <Banner
          status="warning"
          title={vigenteHasta ? "¿Revocar y borrar lo importado?" : "¿Borrar lo importado?"}
          description={
            origen === "mock"
              ? "Borraremos los documentos y obligaciones que trajo la demo. Esto no se puede deshacer."
              : "Borraremos los documentos que importaste desde tus archivos del RCV. Esto no se puede deshacer."
          }
          collapsible={false}
        >
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <Button variant="destructive" label={vigenteHasta ? "Sí, revocar y borrar" : "Sí, borrar"} isLoading={enviando} onClick={revocar} />
            <Button variant="secondary" label="Cancelar" onClick={() => setConfirmando(false)} />
          </Stack>
        </Banner>
      ) : (
        <Stack hAlign="start">
          <Button variant="ghost" label={vigenteHasta ? "Revocar y borrar lo importado" : "Borrar lo importado"} isLoading={enviando} onClick={() => setConfirmando(true)} />
        </Stack>
      )}
      <Resultado estado={estado} />
    </Stack>
  );
}

function SincronizarDemo() {
  const [estado, accion, sincronizando] = useActionState(async () => sincronizarSii(), null);
  return (
    <Stack gap={3}>
      <form action={accion}>
        <Button type="submit" variant="primary" label="Sincronizar con SII (demo)" isLoading={sincronizando} />
      </form>
      <Resultado estado={estado} />
    </Stack>
  );
}

function SubirRcv() {
  const [estado, accion, subiendo] = useActionState(subirRcv, null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [registro, setRegistro] = useState<string | null>(null);
  const [errorLocal, setErrorLocal] = useState<string | null>(null);

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!registro) return setErrorLocal("Elige si el archivo es de compras o de ventas.");
    if (!archivo) return setErrorLocal("Elige el archivo CSV.");
    setErrorLocal(null);
    const fd = new FormData();
    fd.set("registro", registro);
    fd.set("archivo", archivo);
    startTransition(() => accion(fd));
  }

  return (
    <form onSubmit={enviar}>
      <Stack gap={3}>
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
        <Resultado estado={estado} />
      </Stack>
    </form>
  );
}

export function AccionesSii({
  consentimientos,
  importados,
}: {
  consentimientos: Record<OrigenSii, ConsentimientoVista | null>;
  importados: Record<OrigenSii, boolean>;
}) {
  return (
    <Stack direction="horizontal" gap={4} wrap="wrap" vAlign="start">
      <Card padding={6} width={440}>
        <Stack gap={3}>
          <Heading level={3}>Demo del SII</Heading>
          <Text>Trae documentos y obligaciones de ejemplo de los últimos 3 meses. Son datos sintéticos y repetirlo no duplica nada.</Text>
          {consentimientos.mock ? (
            <>
              <SincronizarDemo />
              <RevocarConsentimiento origen="mock" vigenteHasta={consentimientos.mock.vigenteHasta} />
            </>
          ) : (
            <>
              <FormConsentimiento origen="mock" />
              {importados.mock ? <RevocarConsentimiento origen="mock" /> : null}
            </>
          )}
        </Stack>
      </Card>

      <Card padding={6} width={480}>
        <Stack gap={3}>
          <Heading level={3}>Subir tu Registro de Compras y Ventas</Heading>
          <Text>
            Descárgalo tú desde sii.cl (archivo CSV separado por punto y coma); nunca pedimos tu clave. Máximo {MAX_BYTES_RCV / 1024} KB y {MAX_FILAS_RCV} filas.
          </Text>
          {consentimientos.rcv_archivo ? (
            <>
              <SubirRcv />
              <RevocarConsentimiento origen="rcv_archivo" vigenteHasta={consentimientos.rcv_archivo.vigenteHasta} />
            </>
          ) : (
            <>
              <FormConsentimiento origen="rcv_archivo" />
              {importados.rcv_archivo ? <RevocarConsentimiento origen="rcv_archivo" /> : null}
            </>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
