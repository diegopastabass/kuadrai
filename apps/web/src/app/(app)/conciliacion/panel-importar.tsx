"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { decidirConsentimientoCartola, importarCartola, revocarConsentimientoCartola } from "@/lib/data/cartolas/acciones";
import {
  ACCEPT_CARTOLA,
  ALCANCE_CARTOLA_TEXTO,
  FINALIDAD_CARTOLA,
  MAX_BYTES_CARTOLA,
  MAX_FILAS_CARTOLA,
  OPCIONES_BANCO,
  OPCIONES_MESES_CARTOLA,
  type EstadoCartola,
} from "@/lib/data/cartolas/tipos";
import { buscarCoincidencias } from "@/lib/data/conciliacion/acciones";
import type { ResultadoConciliacion } from "@/lib/data/conciliacion/esquemas";
import { subirRcv } from "@/lib/data/documentos/acciones";
import { MAX_BYTES_RCV, type EstadoAccionDocumentos } from "@/lib/data/documentos/tipos";
import type { ConsentimientosCuadre } from "@/lib/data/cuadre/tipos";

type ConBusqueda<T> = T & { busqueda?: ResultadoConciliacion };

const OPCIONES_REGISTRO = [
  { value: "ventas", label: "Ventas (facturas que emitiste)" },
  { value: "compras", label: "Compras (facturas que recibiste)" },
];
const OPCIONES_PLAZO = OPCIONES_MESES_CARTOLA.map((m) => ({ value: String(m), label: m === 36 ? "36 meses (el máximo)" : `${m} meses` }));

function fechaCorta(iso: string): string {
  const [a, m, d] = iso.split("-");
  return a && m && d ? `${d}-${m}-${a}` : iso;
}

/** Después de importar algo nuevo, se buscan coincidencias al tiro para dejar el tablero listo. */
async function conBusqueda<T extends { ok: boolean }>(r: T, hayNuevos: boolean): Promise<ConBusqueda<T>> {
  if (!r.ok || !hayNuevos) return r;
  try {
    return { ...r, busqueda: await buscarCoincidencias() };
  } catch {
    return { ...r, busqueda: { ok: false, mensaje: "Importamos el archivo, pero no pudimos buscar coincidencias. Usa «Buscar coincidencias»." } };
  }
}

function Resultado({ estado }: { estado: ConBusqueda<EstadoCartola> | ConBusqueda<EstadoAccionDocumentos> | null }) {
  // Región viva siempre montada para que el lector de pantalla anuncie el resultado.
  const resumen = estado && "resumen" in estado ? estado.resumen : undefined;
  return (
    <Stack gap={2} aria-live="polite" role="status">
      {estado ? (
        <Banner status={estado.ok ? "success" : "error"} title={estado.mensaje} collapsible={false}>
          {resumen || (estado.detalles && estado.detalles.length > 0) ? (
            <Stack gap={2}>
              {resumen ? (
                <Stack direction="horizontal" gap={1} wrap="wrap">
                  <Token size="sm" color="teal" label={resumen.formato} />
                  <Token size="sm" color="green" label={`${resumen.nuevos} nuevos`} />
                  {resumen.repetidos > 0 ? <Token size="sm" color="gray" label={`${resumen.repetidos} ya estaban`} /> : null}
                  {resumen.rechazadas > 0 ? <Token size="sm" color="red" icon={<Icon icon="warning" />} label={`${resumen.rechazadas} rechazadas`} /> : null}
                  <Token size="sm" label={`${resumen.abonos} abonos · ${resumen.cargos} cargos`} />
                  {resumen.desde ? <Token size="sm" label={`${fechaCorta(resumen.desde)} → ${fechaCorta(resumen.hasta)}`} /> : null}
                </Stack>
              ) : null}
              {estado.detalles && estado.detalles.length > 0 ? (
                <List listStyle="disc">
                  {estado.detalles.map((d) => (
                    <ListItem key={d} label={d} />
                  ))}
                </List>
              ) : null}
            </Stack>
          ) : null}
        </Banner>
      ) : null}
      {estado?.busqueda ? <Banner status={estado.busqueda.ok ? "info" : "warning"} title={estado.busqueda.mensaje} collapsible={false} /> : null}
    </Stack>
  );
}

// ---------------------------------------------------------------- Cartola

function ConsentimientoCartola() {
  const [estado, accion, enviando] = useActionState(decidirConsentimientoCartola, null);
  const [meses, setMeses] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function enviar(decision: "aceptar" | "rechazar") {
    if (decision === "aceptar" && !meses) return setError("Elige por cuánto tiempo autorizas.");
    setError(null);
    const fd = new FormData();
    fd.set("decision", decision);
    if (decision === "aceptar" && meses) fd.set("meses", meses);
    startTransition(() => accion(fd));
  }

  return (
    <Stack gap={3}>
      <Text weight="semibold">Antes de subir tu cartola, necesitamos tu autorización</Text>
      <List listStyle="disc">
        <ListItem label={`Qué datos: ${ALCANCE_CARTOLA_TEXTO}`} />
        <ListItem label={`Para qué: ${FINALIDAD_CARTOLA}`} />
        <ListItem label="Puedes revocarla cuando quieras: borramos lo subido que no esté en una conciliación." />
      </List>
      <Selector
        label="¿Por cuánto tiempo?"
        placeholder="Elige un plazo"
        options={OPCIONES_PLAZO}
        value={meses}
        onChange={setMeses}
        hasClear
        {...(error ? { status: { type: "error" as const, message: error } } : {})}
      />
      <Stack direction="horizontal" gap={2} wrap="wrap">
        <Button variant="secondary" label="Acepto" isLoading={enviando} onClick={() => enviar("aceptar")} />
        <Button variant="secondary" label="No acepto" isDisabled={enviando} onClick={() => enviar("rechazar")} />
      </Stack>
      <Resultado estado={estado} />
    </Stack>
  );
}

function RevocarCartola({ vigenteHasta }: { vigenteHasta: string }) {
  const [estado, accion, enviando] = useActionState(revocarConsentimientoCartola, null);
  const [confirmando, setConfirmando] = useState(false);

  function revocar() {
    const fd = new FormData();
    fd.set("confirmar", "si");
    setConfirmando(false);
    startTransition(() => accion(fd));
  }

  return (
    <Stack gap={2}>
      {confirmando ? (
        <Banner
          status="warning"
          title="¿Revocar y borrar lo subido?"
          description="Borraremos los movimientos que subiste por archivo y que no están en ninguna conciliación. Esto no se puede deshacer."
          collapsible={false}
        >
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <Button variant="destructive" label="Sí, revocar y borrar" isLoading={enviando} onClick={revocar} />
            <Button variant="secondary" label="Cancelar" onClick={() => setConfirmando(false)} />
          </Stack>
        </Banner>
      ) : (
        <Stack direction="horizontal" gap={2} vAlign="center" wrap="wrap">
          <Text type="supporting">{`Autorizado hasta el ${vigenteHasta}.`}</Text>
          <Button variant="ghost" size="sm" label="Revocar" isLoading={enviando} onClick={() => setConfirmando(true)} />
        </Stack>
      )}
      <Resultado estado={estado} />
    </Stack>
  );
}

function SubirCartola() {
  const [estado, accion, subiendo] = useActionState(
    async (previo: ConBusqueda<EstadoCartola> | null, fd: FormData) => {
      const r = await importarCartola(previo, fd);
      return conBusqueda(r, (r.resumen?.nuevos ?? 0) > 0);
    },
    null,
  );
  const [archivo, setArchivo] = useState<File | null>(null);
  const [banco, setBanco] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!archivo) return setError("Elige el archivo de tu cartola.");
    setError(null);
    const fd = new FormData();
    fd.set("archivo", archivo);
    if (banco) fd.set("banco", banco);
    startTransition(() => accion(fd));
  }

  return (
    <form onSubmit={enviar}>
      <Stack gap={3}>
        <FileInput
          label="Archivo de la cartola"
          isLabelHidden
          mode="dropzone"
          accept={ACCEPT_CARTOLA}
          maxSize={MAX_BYTES_CARTOLA}
          value={archivo}
          onChange={(f) => setArchivo(Array.isArray(f) ? (f[0] ?? null) : f)}
          placeholder="Arrastra tu cartola o elígela (CSV, XLS o XLSX)"
          {...(error ? { status: { type: "error" as const, message: error } } : {})}
        />
        <Selector label="Banco (opcional)" placeholder="Lo detectamos por las columnas" options={[...OPCIONES_BANCO]} value={banco} onChange={setBanco} hasClear />
        <Stack hAlign="start">
          <Button type="submit" variant="primary" label="Subir cartola" icon={<Icon icon="upload" />} isLoading={subiendo} />
        </Stack>
        <Resultado estado={estado} />
      </Stack>
    </form>
  );
}

// ---------------------------------------------------------------- RCV

function SubirRcvCuadre() {
  const [estado, accion, subiendo] = useActionState(
    async (previo: ConBusqueda<EstadoAccionDocumentos> | null, fd: FormData) => {
      const r = await subirRcv(previo, fd);
      return conBusqueda(r, r.ok);
    },
    null,
  );
  const [archivo, setArchivo] = useState<File | null>(null);
  const [registro, setRegistro] = useState<string>("ventas");
  const [error, setError] = useState<string | null>(null);

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!archivo) return setError("Elige el archivo CSV del RCV.");
    setError(null);
    const fd = new FormData();
    fd.set("registro", registro);
    fd.set("archivo", archivo);
    startTransition(() => accion(fd));
  }

  return (
    <form onSubmit={enviar}>
      <Stack gap={3}>
        <FileInput
          label="Archivo CSV del RCV"
          isLabelHidden
          mode="dropzone"
          accept=".csv,text/csv"
          maxSize={MAX_BYTES_RCV}
          value={archivo}
          onChange={(f) => setArchivo(Array.isArray(f) ? (f[0] ?? null) : f)}
          placeholder="Arrastra el RCV que bajaste de sii.cl (CSV)"
          {...(error ? { status: { type: "error" as const, message: error } } : {})}
        />
        <Selector label="Registro" options={OPCIONES_REGISTRO} value={registro} onChange={setRegistro} isRequired />
        <Stack hAlign="start">
          <Button type="submit" variant="primary" label="Subir RCV" icon={<Icon icon="upload" />} isLoading={subiendo} />
        </Stack>
        <Resultado estado={estado} />
      </Stack>
    </form>
  );
}

export function PanelImportar({ consentimientos }: { consentimientos: ConsentimientosCuadre }) {
  return (
    <Stack direction="horizontal" gap={4} wrap="wrap" vAlign="start">
      <Card padding={5} width={460}>
        <Stack gap={3}>
          <Stack direction="horizontal" gap={2} vAlign="center">
            <Icon icon="upload" color="accent" />
            <Heading level={2}>Cartola del banco</Heading>
          </Stack>
          <Text type="supporting">
            {`Descárgala tú desde tu banco: nunca te pedimos la clave. Banco de Chile, BancoEstado o cualquier planilla con Fecha, Descripción y Cargos/Abonos. Máximo ${MAX_BYTES_CARTOLA / 1024} KB y ${MAX_FILAS_CARTOLA} movimientos; lo repetido se descarta solo.`}
          </Text>
          {consentimientos.cartola ? (
            <>
              <SubirCartola />
              <RevocarCartola vigenteHasta={consentimientos.cartola} />
            </>
          ) : (
            <ConsentimientoCartola />
          )}
        </Stack>
      </Card>

      <Card padding={5} width={460}>
        <Stack gap={3}>
          <Stack direction="horizontal" gap={2} vAlign="center">
            <Icon icon="upload" color="accent" />
            <Heading level={2}>Registro de Compras y Ventas (SII)</Heading>
          </Stack>
          <Text type="supporting">
            {`El CSV del RCV que descargas de sii.cl (separado por punto y coma). Máximo ${MAX_BYTES_RCV / 1024} KB. Repetirlo no duplica documentos.`}
          </Text>
          {consentimientos.rcv ? (
            <>
              <SubirRcvCuadre />
              <Text type="supporting">{`Autorizado hasta el ${consentimientos.rcv}. Para revocarlo, ve a Documentos.`}</Text>
            </>
          ) : (
            <Stack gap={2}>
              <Text>Para traer tu RCV necesitamos tu autorización: qué datos, para qué y por cuánto tiempo.</Text>
              <Link href="/documentos">Autorizar en Documentos</Link>
            </Stack>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
