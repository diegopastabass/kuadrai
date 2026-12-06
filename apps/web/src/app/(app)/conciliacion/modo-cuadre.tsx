"use client";

import { useMemo, useRef, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Stack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import type { VistaCuadre } from "@/lib/data/cuadre/tipos";
import { BotonBuscar } from "./boton-buscar";
import estilos from "./cuadre.module.css";
import { DetalleEnlace, type NodoResumen } from "./detalle-enlace";
import { PanelImportar } from "./panel-importar";
import { TableroCuadre, type Filtro, type Seleccion } from "./tablero-cuadre";

function Cifra({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string }) {
  return (
    <Card padding={4}>
      <Stack gap={1}>
        <Text type="label">{titulo}</Text>
        <Text size="xl" weight="bold" className="k-num" hasTabularNumbers>
          {valor}
        </Text>
        {detalle ? <Text type="supporting">{detalle}</Text> : null}
      </Stack>
    </Card>
  );
}

/** Muestras de los trazos del tablero, para la leyenda (decorativas: el texto dice lo mismo). */
function Muestra({ clase }: { clase: string }) {
  return (
    <svg width="36" height="10" aria-hidden="true" focusable="false">
      <path d="M 2 5 L 34 5" className={`${estilos.linea} ${clase}`} strokeWidth={3} />
    </svg>
  );
}

export function ModoCuadre({ vista }: { vista: VistaCuadre }) {
  const [filtro, setFiltro] = useState<Filtro>("todo");
  const [verRechazadas, setVerRechazadas] = useState(false);
  const [elegida, setSeleccion] = useState<Seleccion>(null);
  const [cosidos, setCosidos] = useState<ReadonlySet<string>>(new Set());
  // Si lo elegido ya no está (p. ej. tras volver a buscar coincidencias), no hay selección.
  const seleccion = elegida?.tipo === "enlace" && !vista.enlaces.some((l) => l.id === elegida.id) ? null : elegida;
  const panel = useRef<HTMLElement>(null);

  /** Desde el tablero: si el panel quedó debajo (pantalla angosta) y no se ve, se lleva a la vista. */
  function seleccionarDesdeTablero(s: Seleccion) {
    setSeleccion(s);
    requestAnimationFrame(() => {
      const el = panel.current;
      if (!s || !el) return;
      const r = el.getBoundingClientRect();
      if (r.top >= 0 && r.top < window.innerHeight - 120) return;
      el.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  }

  const nodos = useMemo(() => {
    const m = new Map<string, NodoResumen>();
    for (const x of vista.movimientos) {
      m.set(x.clave, { clave: x.clave, titulo: `${x.tipo} del ${x.fechaTexto}`, detalle: `${x.glosa} · ${x.banco}`, monto: `${x.monto > 0 ? "+" : "−"} ${x.montoTexto}`, estado: x.estado });
    }
    for (const x of vista.prefacturas) {
      m.set(x.clave, { clave: x.clave, titulo: `${x.origenEtiqueta} ${x.referencia}`, detalle: `${x.asunto} · ${x.estadoCobro}`, monto: x.montoTexto, estado: x.estado });
    }
    for (const x of vista.documentos) {
      m.set(x.clave, { clave: x.clave, titulo: x.etiqueta, detalle: `${x.contraparte} · ${x.sentidoTexto} · ${x.fuente}`, monto: x.totalTexto, estado: x.estado });
    }
    return m;
  }, [vista.movimientos, vista.prefacturas, vista.documentos]);

  const r = vista.resumen;
  const vacio = vista.movimientos.length === 0 && vista.documentos.length === 0 && vista.prefacturas.length === 0;

  return (
    <Stack gap={6}>
      <Grid columns={{ minWidth: 170, max: 7 }} gap={3}>
        <Card padding={4}>
          <Stack gap={2}>
            <Text type="label">Avance del cuadre</Text>
            <Text size="xl" weight="bold" className="k-num" hasTabularNumbers>
              {`${r.avance} %`}
            </Text>
            <ProgressBar label="Movimientos cuadrados" value={r.avance} variant="accent" isLabelHidden />
          </Stack>
        </Card>
        <Cifra titulo="✓ Cuadrados" valor={String(r.cuadrados)} detalle={`de ${r.movimientos} movimientos`} />
        <Cifra titulo="Por revisar" valor={String(r.porRevisar)} detalle="esperan tu confirmación" />
        <Cifra titulo="Sin calzar" valor={String(r.sinCalzar)} detalle="sin documento ni cobro" />
        <Cifra titulo="Abonos sin calzar" valor={r.abonosSinCalzarTexto} />
        <Cifra titulo="Por cobrar" valor={r.porCobrarTexto} />
        <Cifra titulo="Por pagar" valor={r.porPagarTexto} />
      </Grid>

      <PanelImportar consentimientos={vista.consentimientos} />

      {vista.parcial ? (
        <Banner status="info" title="Mostramos lo más reciente" description="Tienes muchos movimientos o documentos: el tablero muestra hasta 80 por carril, primero los que tienen coincidencias." collapsible={false} />
      ) : null}

      {vacio ? (
        <Card padding={8}>
          <EmptyState
            title="Tu mesa de cuadre está vacía"
            description="Sube tu cartola y tu RCV, y te mostramos qué movimiento calza con qué factura o cobro. Tu plata, cuadrada al toque."
            headingLevel={2}
          />
        </Card>
      ) : (
        <Stack gap={4} className={estilos.zonaCuadre}>
          <Stack direction="horizontal" gap={4} hAlign="between" vAlign="center" wrap="wrap">
            <Stack direction="horizontal" gap={4} vAlign="center" wrap="wrap">
              <SegmentedControl label="Filtrar el tablero" value={filtro} onChange={(v) => setFiltro(v as Filtro)}>
                <SegmentedControlItem value="todo" label="Todo" />
                <SegmentedControlItem value="por_revisar" label={`Por revisar (${vista.enlaces.filter((l) => l.estado === "propuesto").length})`} />
                <SegmentedControlItem value="sin_calzar" label="Sin calzar" />
                <SegmentedControlItem value="cuadrado" label="Cuadrado" />
              </SegmentedControl>
              <Switch label="Ver rechazadas" value={verRechazadas} onChange={setVerRechazadas} />
            </Stack>
            <BotonBuscar />
          </Stack>

          <Stack direction="horizontal" gap={4} wrap="wrap" vAlign="center" aria-label="Leyenda de las líneas">
            <Stack direction="horizontal" gap={1.5} vAlign="center">
              <Muestra clase={estilos.lineaConfirmada!} />
              <Text type="supporting">Cuadrado</Text>
            </Stack>
            <Stack direction="horizontal" gap={1.5} vAlign="center">
              <Muestra clase={estilos.lineaPropuesta!} />
              <Text type="supporting">Probable (60–94 %)</Text>
            </Stack>
            <Stack direction="horizontal" gap={1.5} vAlign="center">
              <Muestra clase={estilos.lineaRevision!} />
              <Text type="supporting">Revisión manual (&lt; 60 %)</Text>
            </Stack>
            <Stack direction="horizontal" gap={1.5} vAlign="center">
              <Muestra clase={estilos.lineaRelacion!} />
              <Text type="supporting">Prefactura → factura</Text>
            </Stack>
            <Text type="supporting">El grosor es la confianza.</Text>
          </Stack>

          <Stack className={estilos.distribucion}>
            <TableroCuadre
              movimientos={vista.movimientos}
              prefacturas={vista.prefacturas}
              documentos={vista.documentos}
              enlaces={vista.enlaces}
              relaciones={vista.relaciones}
              filtro={filtro}
              verRechazadas={verRechazadas}
              seleccion={seleccion}
              onSeleccionar={seleccionarDesdeTablero}
              cosidos={cosidos}
            />
            <Stack ref={panel} className={estilos.panelLateral}>
              <DetalleEnlace
                seleccion={seleccion}
                enlaces={vista.enlaces}
                nodos={nodos}
                onSeleccionar={setSeleccion}
                onConfirmado={(id) => setCosidos((prev) => new Set(prev).add(id))}
              />
            </Stack>
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}
