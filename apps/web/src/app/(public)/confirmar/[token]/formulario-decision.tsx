"use client";

import { startTransition, useActionState, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxList, CheckboxListItem } from "@astryxdesign/core/CheckboxList";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { clp, formatearClp } from "@kuadrai/shared";
import type { VistaConfirmacion } from "@/lib/data/confirmaciones/consultas";
import { DECISION_INICIAL, MAX_COMENTARIO } from "@/lib/data/confirmaciones/esquemas";
import { decidirConfirmacion } from "@/lib/data/confirmaciones/publico";
import { fechaLegible, formatearCantidad, textoRetencionEstimada } from "@/lib/data/honorarios/reglas";
import { AvisoLaboral } from "../../../(app)/honorarios/_componentes/aviso-laboral";

type Vigente = Extract<VistaConfirmacion, { estado: "vigente" }>;

const fechaHora = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * El cliente confirma todo o una parte (lo no marcado queda objetado), u objeta
 * con un comentario. Móvil primero: botones grandes y una sola columna.
 * El servidor vuelve a validar todo (token, vigencia, días y comentario).
 */
export function FormularioDecision({ token, vista }: { token: string; vista: Vigente }) {
  const [estado, accion, pendiente] = useActionState(decidirConfirmacion, DECISION_INICIAL);
  const [elegidos, setElegidos] = useState<string[]>(() => vista.dias.map((d) => d.id));
  const [objetando, setObjetando] = useState(false);
  const [comentario, setComentario] = useState("");
  const [errorLocal, setErrorLocal] = useState<string | null>(null);

  const proyecto = vista.unidad === "proyecto";
  const totalElegido = proyecto
    ? elegidos.length > 0
      ? vista.total
      : clp(0)
    : clp(vista.dias.filter((d) => elegidos.includes(d.id)).reduce((s, d) => s + (d.monto ?? 0), 0));
  // B3: sin inicio de actividades y cliente que no retiene → no está claro quién emite.
  const emisorIncierto = vista.requiereBte && !vista.clienteRetiene;
  const todos = elegidos.length === vista.dias.length;

  if (estado.estado === "ok") {
    return (
      <Card padding={5}>
        <Stack gap={3}>
          <Heading level={1}>¡Listo!</Heading>
          <Banner status="success" role="status" title={estado.mensaje} collapsible={false} />
          <Text type="supporting">Ya puedes cerrar esta página. El link no se puede volver a usar.</Text>
        </Stack>
      </Card>
    );
  }

  function confirmar() {
    if (elegidos.length === 0) return setErrorLocal("Marca al menos un día, o usa «Objetar» si no reconoces ninguno.");
    if (comentario.length > MAX_COMENTARIO) return setErrorLocal(`El comentario puede tener hasta ${MAX_COMENTARIO} caracteres.`);
    setErrorLocal(null);
    const texto = comentario.trim();
    startTransition(() => accion({ token, decision: { tipo: "confirmar", entryIds: elegidos, ...(texto ? { comentario: texto } : {}) } }));
  }

  function objetar() {
    const texto = comentario.trim();
    if (!texto) return setErrorLocal("Cuéntale qué no calza: el comentario es obligatorio al objetar.");
    if (texto.length > MAX_COMENTARIO) return setErrorLocal(`El comentario puede tener hasta ${MAX_COMENTARIO} caracteres.`);
    setErrorLocal(null);
    startTransition(() => accion({ token, decision: { tipo: "objetar", comentario: texto } }));
  }

  const errores = errorLocal ? [errorLocal] : estado.estado === "error" ? estado.errores : [];

  return (
    <Stack gap={4}>
      <Card padding={5}>
        <Stack gap={4}>
          <Stack gap={1}>
            <Heading level={1}>Confirma los servicios de {vista.prestador}</Heading>
            <Text>{vista.servicio}</Text>
            <Text type="supporting" hasTabularNumbers className="k-num">
              Período del acuerdo: {fechaLegible(vista.periodo.desde)} al {fechaLegible(vista.periodo.hasta)}
            </Text>
          </Stack>

          {errores.length > 0 ? <Banner status="error" role="alert" title={errores[0]} collapsible={false} /> : null}

          <CheckboxList
            label={proyecto ? "Hitos a confirmar" : vista.unidad === "hora" ? "Horas a confirmar" : "Días a confirmar"}
            description="Desmarca lo que no reconozcas: quedará objetado."
            value={elegidos}
            onChange={setElegidos}
            hasDividers
            density="balanced"
          >
            {vista.dias.map((d) => (
              <CheckboxListItem
                key={d.id}
                value={d.id}
                align="first-line"
                label={<Text hasTabularNumbers className="k-num">{fechaLegible(d.fecha)}</Text>}
                aria-label={`${fechaLegible(d.fecha)}, ${formatearCantidad(vista.unidad, d.cantidad)}`}
                description={<Text type="supporting">{[formatearCantidad(vista.unidad, d.cantidad), d.hito, d.nota].filter(Boolean).join(" · ")}</Text>}
                endContent={d.monto !== null ? <Text hasTabularNumbers className="k-num">{formatearClp(d.monto)}</Text> : null}
              />
            ))}
          </CheckboxList>

          <Stack gap={1}>
            <Stack direction="horizontal" hAlign="between" vAlign="center">
              <Text weight="semibold">{proyecto ? "Precio pactado del proyecto" : "Total bruto marcado"}</Text>
              <Text size="xl" weight="semibold" hasTabularNumbers className="k-num">
                {formatearClp(totalElegido)}
              </Text>
            </Stack>
            {emisorIncierto ? (
              <Text type="supporting">
                El prestador no tiene inicio de actividades y el cliente no retiene: no está claro quién puede emitir la boleta. Revísalo con tu contador.
              </Text>
            ) : vista.clienteRetiene ? (
              <>
                <Text type="supporting" hasTabularNumbers className="k-num">
                  {textoRetencionEstimada(totalElegido, vista.tasas)}.
                </Text>
                <Text type="supporting">Es una estimación: la tasa depende del año en que se emita la boleta. La retienes al pagar y la declaras en tu F29.</Text>
                {vista.requiereBte ? (
                  <Text type="supporting">Quien presta el servicio no tiene inicio de actividades: la boleta (BTE) la emites tú.</Text>
                ) : null}
              </>
            ) : null}
          </Stack>

          {objetando ? (
            <TextArea
              label="¿Qué no calza?"
              description="Lo verá quien te envió el link. No incluyas datos bancarios ni claves."
              value={comentario}
              onChange={setComentario}
              maxLength={MAX_COMENTARIO}
              rows={4}
              isRequired
            />
          ) : (
            <TextArea
              label="Comentario"
              description="Opcional."
              value={comentario}
              onChange={setComentario}
              maxLength={MAX_COMENTARIO}
              rows={2}
              isOptional
            />
          )}

          {objetando ? (
            <Stack gap={2}>
              <Button label="Enviar objeción" variant="primary" size="lg" isLoading={pendiente} onClick={objetar} />
              <Button label="Volver" variant="ghost" size="lg" isDisabled={pendiente} onClick={() => setObjetando(false)} />
            </Stack>
          ) : (
            <Stack gap={2}>
              <Button
                label={todos ? "Confirmar todo" : `Confirmar ${elegidos.length} de ${vista.dias.length}`}
                variant="primary"
                size="lg"
                isLoading={pendiente}
                isDisabled={elegidos.length === 0}
                onClick={confirmar}
              />
              <Button label="Objetar todo" variant="secondary" size="lg" isDisabled={pendiente} onClick={() => setObjetando(true)} />
            </Stack>
          )}

          <Text type="supporting" hasTabularNumbers>
            Este link sirve una sola vez y vence el {fechaHora.format(vista.venceEn)}.
          </Text>
        </Stack>
      </Card>

      <AvisoLaboral />
    </Stack>
  );
}
