"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { Reconciliation } from "@kuadrai/shared";
import { confirmar, guardarRegla, rechazar } from "@/lib/data/conciliacion/acciones";
import type { NivelVista, ResultadoConciliacion } from "@/lib/data/conciliacion/esquemas";

/** Conciliación ya formateada en el servidor. */
export interface ConciliacionVista {
  id: string;
  estado: Reconciliation["estado"];
  estadoEtiqueta: string;
  confianza: number;
  nivel: NivelVista;
  nivelEtiqueta: string;
  justificacion: string[];
  /** El cobro propuesto todavía tiene su link de Payku pagable. */
  cobroConLinkActivo: boolean;
  movimientos: Array<{ id: string; fecha: string; monto: string; tipo: "Abono" | "Cargo"; glosa: string }>;
  objetivos: Array<{ clave: string; tipo: string; monto: string }>;
}

const COLOR_NIVEL: Record<NivelVista, "green" | "yellow" | "orange"> = { auto: "green", propuesta: "yellow", revision: "orange" };
const COLOR_ESTADO: Record<Reconciliation["estado"], "default" | "green" | "gray"> = { propuesto: "default", confirmado: "green", rechazado: "gray" };

export function DetalleConciliacion({ conciliacion: c }: { conciliacion: ConciliacionVista }) {
  const [resultado, setResultado] = useState<ResultadoConciliacion | null>(null);
  const [enviando, iniciar] = useTransition();

  function ejecutar(accion: () => Promise<ResultadoConciliacion>) {
    iniciar(async () => {
      try {
        setResultado(await accion());
      } catch {
        setResultado({ ok: false, mensaje: "No pudimos guardar tu respuesta. Intenta de nuevo." });
      }
    });
  }

  const primero = c.movimientos[0];
  const titulo =
    c.movimientos.length === 1 && primero
      ? `${primero.tipo} de ${primero.monto} el ${primero.fecha}`
      : `${c.movimientos.length} movimientos`;

  return (
    <Stack gap={3}>
      <Stack gap={2}>
        <Heading level={3}>
          <Text as="span" hasTabularNumbers>
            {titulo}
          </Text>
        </Heading>
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Token label={`Confianza ${c.confianza} % · ${c.nivelEtiqueta}`} color={COLOR_NIVEL[c.nivel]} size="sm" />
          <Token label={c.estadoEtiqueta} color={COLOR_ESTADO[c.estado]} size="sm" />
        </Stack>
      </Stack>

      <Stack gap={1}>
        {c.movimientos.map((m) => (
          <Text key={m.id} type="supporting" hasTabularNumbers>
            {`${m.tipo} ${m.monto} · ${m.fecha} · Glosa del banco: ${m.glosa}`}
          </Text>
        ))}
        {c.objetivos.map((o) => (
          <Text key={o.clave} hasTabularNumbers>
            {`Se aplica a: ${o.tipo} por ${o.monto}`}
          </Text>
        ))}
      </Stack>

      <Stack gap={1}>
        <Text weight="semibold">¿Por qué creemos que calza?</Text>
        {c.justificacion.map((frase) => (
          <Text key={frase}>{frase}</Text>
        ))}
      </Stack>

      {c.estado === "propuesto" ? (
        <Stack gap={2}>
          {c.cobroConLinkActivo ? (
            <Banner
              status="warning"
              title="El link de Payku de este cobro sigue activo"
              description="Si confirmas, el cobro queda pagado en kuadrAI, pero tu cliente todavía podría pagarlo en Payku y pagarte dos veces. Si ya te pagó por transferencia, anula el link en Cobros."
              collapsible={false}
            />
          ) : null}
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <Button
              label="Confirmar"
              aria-label={`Confirmar: ${titulo.toLowerCase()}`}
              variant="primary"
              isDisabled={enviando}
              onClick={() => ejecutar(() => confirmar({ reconciliationId: c.id }))}
            />
            <Button
              label="Rechazar"
              aria-label={`Rechazar: ${titulo.toLowerCase()}`}
              variant="secondary"
              isDisabled={enviando}
              onClick={() => ejecutar(() => rechazar({ reconciliationId: c.id }))}
            />
          </Stack>
          <Text type="supporting">
            Nada se cuadra sin tu confirmación, salvo cobros ya pagados en Payku de hasta $300.000 que calzan casi con
            certeza.
          </Text>
        </Stack>
      ) : null}

      {c.estado === "confirmado" ? (
        <Stack gap={2} hAlign="start">
          <Button
            label="Recordar esta regla"
            variant="secondary"
            isDisabled={enviando}
            onClick={() => ejecutar(() => guardarRegla({ reconciliationId: c.id }))}
          />
          <Text type="supporting">
            Asocia el nombre de quien pagó con este cliente o proveedor para la próxima vez.
          </Text>
        </Stack>
      ) : null}

      {resultado ? <Banner role="status" status={resultado.ok ? "success" : "error"} title={resultado.mensaje} /> : null}
    </Stack>
  );
}
