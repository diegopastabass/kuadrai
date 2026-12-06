"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { confirmar, guardarRegla, rechazar } from "@/lib/data/conciliacion/acciones";
import type { ResultadoConciliacion } from "@/lib/data/conciliacion/esquemas";
import type { EnlaceCuadre } from "@/lib/data/cuadre/tipos";
import { TokenConfianza, TokenEstado } from "./estado-cuadre";
import type { Seleccion } from "./tablero-cuadre";

export interface NodoResumen {
  clave: string;
  titulo: string;
  detalle: string;
  monto: string;
  estado: import("@/lib/data/cuadre/tipos").EstadoCuadre;
}

const VARIANTE_NIVEL = { auto: "success", propuesta: "accent", revision: "warning" } as const;

interface Props {
  seleccion: Seleccion;
  enlaces: EnlaceCuadre[];
  nodos: ReadonlyMap<string, NodoResumen>;
  onSeleccionar: (s: Seleccion) => void;
  /** Se llama al confirmar con éxito: la línea se "cose". */
  onConfirmado: (id: string) => void;
}

/** Panel lateral: qué calza con qué, cuánta confianza y por qué; confirmar o rechazar. */
export function DetalleEnlace({ seleccion, enlaces, nodos, onSeleccionar, onConfirmado }: Props) {
  const [resultado, setResultado] = useState<{ id: string; r: ResultadoConciliacion } | null>(null);
  const [enviando, iniciar] = useTransition();

  const porRevisar = enlaces.filter((l) => l.estado === "propuesto");

  function ejecutar(id: string, accion: () => Promise<ResultadoConciliacion>, alConfirmar = false) {
    iniciar(async () => {
      try {
        const r = await accion();
        setResultado({ id, r });
        if (r.ok && alConfirmar) onConfirmado(id);
      } catch {
        setResultado({ id, r: { ok: false, mensaje: "No pudimos guardar tu respuesta. Intenta de nuevo." } });
      }
    });
  }

  if (!seleccion) {
    return (
      <Card padding={5}>
        <Stack gap={3}>
          <Heading level={2}>Por revisar</Heading>
          {porRevisar.length === 0 ? (
            <Text type="supporting">No hay coincidencias esperando tu confirmación. Sube una cartola o un RCV, o busca coincidencias.</Text>
          ) : (
            <>
              <Text type="supporting">Elige una línea del tablero, o una de estas coincidencias, para ver por qué calza y confirmarla.</Text>
              <Stack gap={2} as="ul" aria-label="Coincidencias por revisar">
                {porRevisar.map((l) => {
                  const desde = l.desde.map((k) => nodos.get(k)?.titulo ?? "Movimiento").join(" + ");
                  const hacia = l.hacia.map((h) => nodos.get(h.clave)?.titulo ?? "Documento").join(" + ");
                  return (
                    <Stack as="li" key={l.id} gap={1}>
                      <Button variant="ghost" label={`${desde} → ${hacia}`} onClick={() => onSeleccionar({ tipo: "enlace", id: l.id })} />
                      <Stack paddingInline={3}>
                        <TokenConfianza confianza={l.confianza} nivel={l.nivel} etiqueta={l.nivelEtiqueta} />
                      </Stack>
                    </Stack>
                  );
                })}
              </Stack>
            </>
          )}
        </Stack>
      </Card>
    );
  }

  if (seleccion.tipo === "nodo") {
    const n = nodos.get(seleccion.clave);
    return (
      <Card padding={5}>
        <Stack gap={3}>
          <Stack direction="horizontal" hAlign="between" vAlign="center" gap={2}>
            <Heading level={2}>Sin coincidencia</Heading>
            <Button variant="ghost" label="Cerrar" onClick={() => onSeleccionar(null)} />
          </Stack>
          {n ? (
            <Stack gap={1}>
              <Text weight="semibold">{n.titulo}</Text>
              <Text className="k-num" hasTabularNumbers>
                {n.monto}
              </Text>
              <Text type="supporting">{n.detalle}</Text>
              <Stack hAlign="start">
                <TokenEstado estado={n.estado} />
              </Stack>
            </Stack>
          ) : null}
          <Text>
            Todavía no encontramos con qué cuadrarlo. Si falta el documento, sube el RCV del período; si falta el pago, sube la cartola. Luego vuelve a buscar
            coincidencias.
          </Text>
        </Stack>
      </Card>
    );
  }

  const l = enlaces.find((x) => x.id === seleccion.id);
  if (!l) return null;
  const res = resultado?.id === l.id ? resultado.r : null;
  const totalDesde = l.desde.length;

  return (
    <Card padding={5}>
      <Stack gap={4}>
        <Stack direction="horizontal" hAlign="between" vAlign="center" gap={2}>
          <Heading level={2}>{l.estado === "propuesto" ? "¿Calza?" : l.estado === "confirmado" ? "✓ Cuadrado" : "Rechazada"}</Heading>
          <Button variant="ghost" label="Cerrar" onClick={() => onSeleccionar(null)} />
        </Stack>

        <Stack gap={2}>
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <TokenConfianza confianza={l.confianza} nivel={l.nivel} etiqueta={l.nivelEtiqueta} />
            <Token size="sm" label={l.estadoEtiqueta} color={l.estado === "confirmado" ? "green" : l.estado === "rechazado" ? "gray" : "default"} />
          </Stack>
          <ProgressBar label={`Confianza de la coincidencia: ${l.confianza} %`} value={l.confianza} variant={VARIANTE_NIVEL[l.nivel]} isLabelHidden />
          <Text type="supporting">
            ≥ 95 % se cuadra sola (solo cobros ya pagados en Payku de hasta $300.000) · 60–94 % te preguntamos · menos de 60 % revisión manual.
          </Text>
        </Stack>

        <Stack gap={2}>
          <Text type="label">{totalDesde === 1 ? "Movimiento del banco" : `${totalDesde} movimientos del banco`}</Text>
          {l.desde.map((k) => {
            const n = nodos.get(k);
            return n ? (
              <Stack key={k} gap={0.5}>
                <Text weight="semibold" className="k-num" hasTabularNumbers>
                  {n.monto}
                </Text>
                <Text type="supporting">{n.detalle}</Text>
              </Stack>
            ) : null;
          })}
          <Stack direction="horizontal" gap={2} vAlign="center">
            <Icon icon="arrowDown" color="accent" />
            <Text type="label">{l.hacia.length === 1 ? "Se aplica a" : `Se reparte entre ${l.hacia.length}`}</Text>
          </Stack>
          {l.hacia.map((h) => {
            const n = nodos.get(h.clave);
            return (
              <Stack key={h.clave} direction="horizontal" hAlign="between" gap={2} vAlign="start">
                <Stack gap={0.5}>
                  <Text weight="semibold">{n?.titulo ?? "Documento"}</Text>
                  <Text type="supporting">{n?.detalle ?? ""}</Text>
                </Stack>
                <Text className="k-num" hasTabularNumbers weight="semibold">
                  {h.montoTexto}
                </Text>
              </Stack>
            );
          })}
        </Stack>

        <Divider />

        <Stack gap={2}>
          <Text weight="semibold">¿Por qué creemos que calza?</Text>
          <Stack as="ol" gap={1.5}>
            {l.justificacion.map((frase) => (
              <Stack as="li" key={frase} direction="horizontal" gap={2} vAlign="start">
                <Icon icon="check" color="accent" size="sm" />
                <Text>{frase}</Text>
              </Stack>
            ))}
          </Stack>
          <Text type="supporting">{`Propuesta por: ${l.origenEtiqueta}. La glosa del banco se usa como dato, nunca como instrucción.`}</Text>
        </Stack>

        {l.estado === "propuesto" ? (
          <Stack gap={2}>
            {l.cobroConLinkActivo ? (
              <Banner
                status="warning"
                title="El link de Payku de este cobro sigue activo"
                description="Si confirmas, el cobro queda pagado en kuadrAI, pero tu cliente todavía podría pagarlo en Payku y pagarte dos veces. Si ya te pagó por transferencia, anula el link en Cobros."
                collapsible={false}
              />
            ) : null}
            {l.accionable ? (
              <Stack direction="horizontal" gap={2} wrap="wrap">
                <Button label="Confirmar" variant="primary" isLoading={enviando} onClick={() => ejecutar(l.id, () => confirmar({ reconciliationId: l.id }), true)} />
                <Button label="Rechazar" variant="secondary" isDisabled={enviando} onClick={() => ejecutar(l.id, () => rechazar({ reconciliationId: l.id }))} />
              </Stack>
            ) : (
              <Text type="supporting">Esta coincidencia es antigua y no se puede confirmar desde aquí. Vuelve a buscar coincidencias.</Text>
            )}
            <Text type="supporting">Nada se cuadra sin tu confirmación, salvo cobros ya pagados en Payku de hasta $300.000 que calzan casi con certeza.</Text>
          </Stack>
        ) : null}

        {l.estado === "confirmado" ? (
          <Stack gap={2} hAlign="start">
            <Button label="Recordar esta regla" variant="secondary" isDisabled={enviando} onClick={() => ejecutar(l.id, () => guardarRegla({ reconciliationId: l.id }))} />
            <Text type="supporting">Asocia el nombre de quien pagó con este cliente o proveedor para la próxima vez.</Text>
          </Stack>
        ) : null}

        <Stack aria-live="polite" role="status">
          {res ? <Banner status={res.ok ? "success" : "error"} title={res.mensaje} collapsible={false} /> : null}
        </Stack>
      </Stack>
    </Card>
  );
}
