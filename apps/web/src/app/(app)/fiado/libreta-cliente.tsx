"use client";

import { useActionState, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { useClipboard } from "@astryxdesign/core/hooks";
import { Stack } from "@astryxdesign/core/Stack";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { EstadoCobroBadge, type EstadoCobro } from "@/components/brand/EstadoCobroBadge";
import { anotarFiado, cobrarFiadoConLink, registrarAbono, type ResultadoFiado } from "@/lib/data/fiado/acciones";
import { AccionesLink, LinkCobro } from "../cobros/link-cobro";

export interface FilaMovimiento extends Record<string, unknown> {
  id: string;
  fecha: string;
  tipo: "cargo" | "abono";
  detalle: string;
  porLink: boolean;
  montoClp: string;
}

export interface FilaLinkAbierto extends Record<string, unknown> {
  id: string;
  referencia: string;
  montoClp: string;
  estado: EstadoCobro;
  url?: string;
}

/** Libreta de un cliente, con montos ya formateados en el servidor. */
export interface LibretaClienteVista {
  id: string;
  clienteNombre: string;
  saldo: number;
  saldoClp: string;
  topeClp?: string;
  cercaDelTope: boolean;
  /** false si no se pudieron leer todos sus cobros: se bloquea "Cobrar con link". */
  saldoConfiable: boolean;
  /** `idempotencyKey` de cada formulario (UUID generado al renderizar en el servidor). */
  claves: { cargo: string; abono: string; link: string };
  abonadoPorLinkClp?: string;
  enCursoClp?: string;
  /** Sugerencia para "Cobrar con link" (lo que se puede cobrar sin pasarse), sin "$". */
  disponibleParaLink: string;
  movimientos: FilaMovimiento[];
  linksAbiertos: FilaLinkAbierto[];
  /** Texto amable para que la persona lo copie y lo envíe ella misma. */
  recordatorio: string;
}

const columnasMovimientos: TableColumn<FilaMovimiento>[] = [
  { key: "fecha", header: "Fecha", renderCell: (f) => <Text className="k-num">{f.fecha}</Text> },
  {
    key: "tipo",
    header: "Tipo",
    renderCell: (f) => <Text>{f.tipo === "cargo" ? "Fiado" : f.porLink ? "Abono por link" : "Abono en efectivo"}</Text>,
  },
  { key: "detalle", header: "Detalle" },
  {
    key: "montoClp",
    header: "Monto",
    align: "end",
    renderCell: (f) => <Text className="k-num">{f.tipo === "cargo" ? `+${f.montoClp}` : `−${f.montoClp}`}</Text>,
  },
];

const columnasLinks: TableColumn<FilaLinkAbierto>[] = [
  { key: "referencia", header: "Referencia", renderCell: (f) => <Text hasTabularNumbers type="code">{f.referencia}</Text> },
  { key: "montoClp", header: "Monto", align: "end", renderCell: (f) => <Text className="k-num">{f.montoClp}</Text> },
  { key: "estado", header: "Estado", renderCell: (f) => <EstadoCobroBadge estado={f.estado} /> },
  { key: "url", header: "Link", renderCell: (f) => (f.url ? <AccionesLink url={f.url} tamano="sm" /> : <Text color="secondary">Sin link</Text>) },
];

export function LibretaCliente({ libreta }: { libreta: LibretaClienteVista }) {
  const debe = libreta.saldo > 0;
  return (
    <Card padding={6} width="100%">
      <Stack gap={4}>
        <Stack direction="horizontal" gap={3} wrap="wrap" vAlign="center">
          <Heading level={3}>{libreta.clienteNombre}</Heading>
          {libreta.saldo < 0 ? (
            <Badge variant="info" label="Saldo a favor" />
          ) : debe ? (
            libreta.cercaDelTope ? <Badge variant="warning" label="Cerca del tope" /> : <Badge variant="neutral" label="Debe" />
          ) : (
            <Badge variant="success" label="Al día" />
          )}
        </Stack>
        <Stack direction="horizontal" gap={6} wrap="wrap">
          <Stack gap={1}>
            <Text type="supporting" color="secondary">
              {libreta.saldo < 0 ? "Saldo a favor del cliente" : "Te debe"}
            </Text>
            <Text type="large" weight="bold" className="k-num" hasTabularNumbers>
              {libreta.saldoClp}
            </Text>
          </Stack>
          <Stack gap={1}>
            <Text type="supporting" color="secondary">
              Tope
            </Text>
            <Text className="k-num" hasTabularNumbers>
              {libreta.topeClp ?? "Sin tope"}
            </Text>
          </Stack>
          {libreta.abonadoPorLinkClp ? (
            <Stack gap={1}>
              <Text type="supporting" color="secondary">
                Pagado por link (ya descontado)
              </Text>
              <Text className="k-num" hasTabularNumbers>
                {libreta.abonadoPorLinkClp}
              </Text>
            </Stack>
          ) : null}
          {libreta.enCursoClp ? (
            <Stack gap={1}>
              <Text type="supporting" color="secondary">
                En links sin pagar
              </Text>
              <Text className="k-num" hasTabularNumbers>
                {libreta.enCursoClp}
              </Text>
            </Stack>
          ) : null}
        </Stack>

        <Divider />
        <Stack direction="horizontal" gap={6} wrap="wrap" vAlign="start">
          <FormularioMovimiento ledgerId={libreta.id} tipo="cargo" clave={libreta.claves.cargo} />
          <FormularioMovimiento ledgerId={libreta.id} tipo="abono" clave={libreta.claves.abono} />
        </Stack>

        <Divider />
        {libreta.saldoConfiable ? (
          <FormularioCobrarLink ledgerId={libreta.id} clave={libreta.claves.link} sugerido={libreta.disponibleParaLink} habilitado={debe} />
        ) : (
          <Banner
            status="warning"
            title="No podemos crear links para este cliente por ahora"
            description="Tiene demasiados cobros para calcular su saldo con seguridad. Revisa sus cobros en la sección Cobros."
            collapsible={false}
          />
        )}
        {libreta.linksAbiertos.length > 0 ? <Table data={libreta.linksAbiertos} columns={columnasLinks} idKey="id" verticalAlign="top" /> : null}

        {debe ? (
          <>
            <Divider />
            <Recordatorio texto={libreta.recordatorio} />
          </>
        ) : null}

        <Divider />
        <Heading level={4}>Movimientos</Heading>
        {libreta.movimientos.length > 0 ? (
          <Table data={libreta.movimientos} columns={columnasMovimientos} idKey="id" verticalAlign="top" />
        ) : (
          <Text color="secondary">Sin movimientos todavía.</Text>
        )}
      </Stack>
    </Card>
  );
}

function FormularioMovimiento({ ledgerId, tipo, clave }: { ledgerId: string; tipo: "cargo" | "abono"; clave: string }) {
  const [estado, accion, enviando] = useActionState<ResultadoFiado | null, FormData>(tipo === "cargo" ? anotarFiado : registrarAbono, null);
  const [monto, setMonto] = useState("");
  const [detalle, setDetalle] = useState("");
  const errores = estado?.ok === false ? estado.errores : undefined;
  const error = (m?: string) => (m ? { type: "error" as const, message: m } : undefined);
  const exito = estado?.ok ? estado.mensaje : undefined;

  return (
    <form action={accion}>
      <input type="hidden" name="ledgerId" value={ledgerId} />
      <input type="hidden" name="idempotencyKey" value={clave} />
      <Stack gap={3}>
        <Heading level={4}>{tipo === "cargo" ? "Anotar fiado" : "Registrar abono en efectivo"}</Heading>
        {estado?.ok === false && estado.mensaje && !errores?.monto ? <Banner status="error" title={estado.mensaje} collapsible={false} /> : null}
        {exito ? <Banner status="success" title={exito} collapsible={false} /> : null}
        <TextInput
          label="Monto (CLP)"
          htmlName="monto"
          inputMode="numeric"
          placeholder={tipo === "cargo" ? "8.500" : "5.000"}
          value={monto}
          onChange={setMonto}
          status={error(errores?.monto)}
          isReadOnly={enviando}
          isRequired
        />
        <TextInput
          label="Detalle"
          htmlName="detalle"
          placeholder={tipo === "cargo" ? "Dos kuchen" : "Abono en efectivo"}
          value={detalle}
          onChange={setDetalle}
          status={error(errores?.detalle)}
          isReadOnly={enviando}
          isOptional
        />
        <Stack hAlign="start">
          <Button type="submit" label={tipo === "cargo" ? "Anotar fiado" : "Registrar abono"} variant={tipo === "cargo" ? "primary" : "secondary"} isLoading={enviando} />
        </Stack>
      </Stack>
    </form>
  );
}

function FormularioCobrarLink({ ledgerId, clave, sugerido, habilitado }: { ledgerId: string; clave: string; sugerido: string; habilitado: boolean }) {
  const [estado, accion, enviando] = useActionState<ResultadoFiado | null, FormData>(cobrarFiadoConLink, null);
  const [monto, setMonto] = useState(sugerido);
  const [email, setEmail] = useState("");
  const errores = estado?.ok === false ? estado.errores : undefined;
  const error = (m?: string) => (m ? { type: "error" as const, message: m } : undefined);

  return (
    <Stack gap={3}>
      <Heading level={4}>Cobrar con link</Heading>
      <Text color="secondary">Creamos un link de Payku por lo que tú indiques (hasta lo que debe). Tú se lo compartes; nosotros no le escribimos.</Text>
      {estado?.ok === false && estado.mensaje && !errores?.monto ? <Banner status="error" title={estado.mensaje} collapsible={false} /> : null}
      {estado?.ok && estado.cobro ? (
        <Banner status="success" title={estado.mensaje ?? "Link creado"} collapsible={false}>
          <LinkCobro url={estado.cobro.url} referencia={estado.cobro.referencia} />
        </Banner>
      ) : null}
      <form action={accion}>
        <input type="hidden" name="ledgerId" value={ledgerId} />
        <input type="hidden" name="idempotencyKey" value={clave} />
        <Stack gap={3}>
          <Stack direction="horizontal" gap={4} wrap="wrap">
            <TextInput
              label="Monto a cobrar (CLP)"
              htmlName="monto"
              inputMode="numeric"
              value={monto}
              onChange={setMonto}
              status={error(errores?.monto)}
              isReadOnly={enviando}
              isDisabled={!habilitado}
              isRequired
            />
            <TextInput
              label="Correo del cliente"
              description="Payku lo pide para el comprobante. Lo guardamos cifrado."
              type="email"
              htmlName="emailPagador"
              inputMode="email"
              autoCapitalize="none"
              autoComplete="off"
              placeholder="cliente@correo.cl"
              value={email}
              onChange={setEmail}
              status={error(errores?.emailPagador)}
              isReadOnly={enviando}
              isDisabled={!habilitado}
              isRequired
            />
          </Stack>
          <Stack hAlign="start">
            <Button
              type="submit"
              label="Crear link de cobro"
              variant="secondary"
              isLoading={enviando}
              isDisabled={!habilitado}
            />
          </Stack>
        </Stack>
      </form>
    </Stack>
  );
}

function Recordatorio({ texto }: { texto: string }) {
  const [visible, setVisible] = useState(false);
  const { copy, isCopied } = useClipboard({ announce: "Recordatorio copiado" });
  return (
    <Stack gap={3}>
      <Heading level={4}>Recordatorio amable</Heading>
      <Text color="secondary">Te lo dejamos escrito para que lo revises, lo copies y lo mandes tú. kuadrAI no envía mensajes.</Text>
      {visible ? (
        <Stack gap={2}>
          <TextArea label="Texto del recordatorio" value={texto} rows={5} isReadOnly />
          <Stack hAlign="start">
            <Button label={isCopied ? "Copiado" : "Copiar texto"} clickAction={async () => {
                await copy(texto);
              }} />
          </Stack>
        </Stack>
      ) : (
        <Stack hAlign="start">
          <Button label="Preparar recordatorio" variant="ghost" clickAction={() => setVisible(true)} />
        </Stack>
      )}
    </Stack>
  );
}
