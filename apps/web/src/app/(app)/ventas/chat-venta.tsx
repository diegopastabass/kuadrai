"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ChatMessage, ChatMessageBubble, ChatMessageList } from "@astryxdesign/core/Chat";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { confirmarVenta, previsualizarVenta, type VentaPropuesta } from "@/lib/data/ventas/acciones";
import { LinkCobro } from "../cobros/link-cobro";

type Turno =
  | { id: number; de: "user"; texto: string }
  | { id: number; de: "assistant"; tipo: "propuesta"; venta: VentaPropuesta }
  | { id: number; de: "assistant"; tipo: "error"; texto: string }
  | { id: number; de: "assistant"; tipo: "creado"; venta: VentaPropuesta; cobro: { referencia: string; url: string } };

type TurnoNuevo = Turno extends infer T ? (T extends Turno ? Omit<T, "id"> : never) : never;

const LARGO_MAXIMO = 200;

/**
 * Caja estilo chat para registrar una venta. El mensaje se interpreta en el
 * servidor (parser determinista, sin IA) y se muestra el resumen. El link de
 * Payku se crea SOLO al confirmar, con el correo del comprador. No se envía nada
 * a nadie: la persona comparte el link.
 */
export function ChatVenta() {
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const [mensaje, setMensaje] = useState("");
  const [email, setEmail] = useState("");
  const [errorEmail, setErrorEmail] = useState<string | undefined>();
  /** Texto exacto que se confirmará (el servidor lo vuelve a interpretar). */
  const [porConfirmar, setPorConfirmar] = useState<{ texto: string; venta: VentaPropuesta; idempotencyKey: string } | null>(null);
  const [pendiente, iniciar] = useTransition();
  const [siguienteId, setSiguienteId] = useState(1);

  const agregar = (...nuevos: TurnoNuevo[]) => {
    setTurnos((previos) => [...previos, ...nuevos.map((t, i) => ({ ...t, id: siguienteId + i }) as Turno)]);
    setSiguienteId((n) => n + nuevos.length);
  };

  function interpretar() {
    const texto = mensaje.trim();
    if (!texto || pendiente) return;
    iniciar(async () => {
      const r = await previsualizarVenta(texto);
      if (r.ok) {
        agregar({ de: "user", texto }, { de: "assistant", tipo: "propuesta", venta: r.venta });
        setPorConfirmar({ texto, venta: r.venta, idempotencyKey: r.idempotencyKey });
        setMensaje("");
      } else {
        agregar({ de: "user", texto }, { de: "assistant", tipo: "error", texto: r.mensaje });
        setPorConfirmar(null);
      }
    });
  }

  function confirmar() {
    if (!porConfirmar || pendiente) return;
    setErrorEmail(undefined);
    iniciar(async () => {
      const r = await confirmarVenta({ mensaje: porConfirmar.texto, emailComprador: email, idempotencyKey: porConfirmar.idempotencyKey });
      if (r.ok) {
        agregar({ de: "assistant", tipo: "creado", venta: r.venta, cobro: r.cobro });
        setPorConfirmar(null);
        setEmail("");
      } else if (r.campo === "emailComprador") {
        setErrorEmail(r.mensaje);
      } else {
        agregar({ de: "assistant", tipo: "error", texto: r.mensaje });
        setPorConfirmar(null);
      }
    });
  }

  return (
    <Stack gap={4} hAlign="stretch">
      {turnos.length === 0 ? (
        <Text color="secondary">
          Escribe la venta como se la contarías a alguien, por ejemplo: “véndele 3 tortas a la Sra. Ana a $12.000 c/u” o “2 kuchen
          de $8.500 para Don Pepe”.
        </Text>
      ) : (
        <ChatMessageList>
          {turnos.map((t) => (
            <ChatMessage key={t.id} sender={t.de}>
              <ChatMessageBubble>
                <Burbuja turno={t} />
              </ChatMessageBubble>
            </ChatMessage>
          ))}
        </ChatMessageList>
      )}

      {porConfirmar ? (
        <form action={confirmar}>
          <Stack gap={3} hAlign="stretch">
            <TextInput
              label="Correo del comprador"
              description="Payku lo pide para enviarle el comprobante. Lo guardamos cifrado y no le escribimos."
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoComplete="off"
              placeholder="cliente@correo.cl"
              value={email}
              onChange={setEmail}
              status={errorEmail ? { type: "error", message: errorEmail } : undefined}
              isReadOnly={pendiente}
              isRequired
            />
            <Stack direction="horizontal" gap={2} wrap="wrap">
              <Button type="submit" label={`Confirmar y crear link por ${porConfirmar.venta.totalClp}`} variant="primary" isLoading={pendiente} />
              <Button label="Cancelar" variant="ghost" clickAction={() => setPorConfirmar(null)} isDisabled={pendiente} />
            </Stack>
          </Stack>
        </form>
      ) : (
        <form action={interpretar}>
          <Stack gap={3} hAlign="stretch">
            <TextInput
              label="Tu mensaje"
              placeholder="véndele 3 tortas a la Sra. Ana a $12.000 c/u"
              value={mensaje}
              onChange={(v) => setMensaje(v.slice(0, LARGO_MAXIMO))}
              autoComplete="off"
              enterKeyHint="send"
              isReadOnly={pendiente}
              isRequired
            />
            <Stack hAlign="start">
              <Button type="submit" label="Interpretar venta" variant="primary" isLoading={pendiente} />
            </Stack>
          </Stack>
        </form>
      )}
    </Stack>
  );
}

function Burbuja({ turno }: { turno: Turno }) {
  if (turno.de === "user") return <Text>{turno.texto}</Text>;
  if (turno.tipo === "error") return <Banner status="warning" title={turno.texto} collapsible={false} />;
  if (turno.tipo === "propuesta") {
    return (
      <Stack gap={2}>
        <Text weight="semibold">Entendí esto. ¿Lo confirmas?</Text>
        <Text className="k-num" hasTabularNumbers>
          {turno.venta.resumen}
        </Text>
        <Text type="supporting" color="secondary">
          Total a cobrar: <Text className="k-num" hasTabularNumbers>{turno.venta.totalClp}</Text>. Revisa los datos: si algo no
          calza, cancela y escríbelo de nuevo.
        </Text>
      </Stack>
    );
  }
  return (
    <Stack gap={3}>
      <Text weight="semibold">Listo, tu link de cobro está creado. Compártelo tú con {turno.venta.cliente}.</Text>
      <LinkCobro url={turno.cobro.url} referencia={turno.cobro.referencia} />
    </Stack>
  );
}
