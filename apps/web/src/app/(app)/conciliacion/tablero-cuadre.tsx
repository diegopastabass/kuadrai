"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Icon } from "@astryxdesign/core/Icon";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { DocumentoCuadre, EnlaceCuadre, EstadoCuadre, MovimientoCuadre, PrefacturaCuadre, RelacionDocumento } from "@/lib/data/cuadre/tipos";
import estilos from "./cuadre.module.css";
import { TokenEstado } from "./estado-cuadre";

export type Filtro = "todo" | "por_revisar" | "sin_calzar" | "cuadrado";
export type Seleccion = { tipo: "enlace"; id: string } | { tipo: "nodo"; clave: string } | null;

interface Props {
  movimientos: MovimientoCuadre[];
  prefacturas: PrefacturaCuadre[];
  documentos: DocumentoCuadre[];
  enlaces: EnlaceCuadre[];
  relaciones: RelacionDocumento[];
  filtro: Filtro;
  verRechazadas: boolean;
  seleccion: Seleccion;
  onSeleccionar: (s: Seleccion) => void;
  /** Enlaces recién confirmados: su línea se "cose" con una animación. */
  cosidos: ReadonlySet<string>;
}

interface Punto {
  izq: number;
  der: number;
  y: number;
}

const ORIGEN_MOVIMIENTO: Record<MovimientoCuadre["origen"], string> = {
  archivo: "Subida por archivo",
  finanzas_abiertas: "Finanzas abiertas",
  demo: "Cartola de demo",
};

const pasaFiltro = (estado: EstadoCuadre, filtro: Filtro) => filtro === "todo" || estado === filtro;

/** Distancia (px) desde el borde de la tarjeta de origen a la insignia de confianza: queda en el espacio entre carriles. */
const DISTANCIA_INSIGNIA = 44;

/**
 * Curva entre dos puntos (de izquierda a derecha) y dónde va su insignia: en el
 * primer espacio libre, para que no quede tapada por las tarjetas del carril central.
 */
function curva(x1: number, y1: number, x2: number, y2: number): { d: string; mx: number; my: number } {
  const dx = Math.max(40, (x2 - x1) * 0.45);
  const c1x = x1 + dx;
  const c2x = x2 - dx;
  const punto = (t: number) => {
    const u = 1 - t;
    return { x: u * u * u * x1 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x2, y: u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2 };
  };
  const objetivo = x1 + Math.min(DISTANCIA_INSIGNIA, (x2 - x1) / 2);
  let m = punto(0.5);
  for (let t = 0; t <= 0.5; t += 0.01) {
    const q = punto(t);
    if (q.x >= objetivo) {
      m = q;
      break;
    }
  }
  return { d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`, mx: m.x, my: m.y };
}

function claseLinea(l: EnlaceCuadre): string {
  if (l.estado === "rechazado") return estilos.lineaRechazada!;
  if (l.estado === "confirmado") return estilos.lineaConfirmada!;
  return l.nivel === "revision" ? estilos.lineaRevision! : estilos.lineaPropuesta!;
}

/** Grosor según la confianza: de 1,5 px (0 %) a 5 px (100 %). */
const grosor = (confianza: number) => 1.5 + (confianza / 100) * 3.5;

export function TableroCuadre(p: Props) {
  const contenedor = useRef<HTMLElement>(null);
  const lineasRef = useRef<SVGSVGElement>(null);
  const nodos = useRef(new Map<string, HTMLElement>());
  const [puntos, setPuntos] = useState<Record<string, Punto>>({});
  const [hover, setHover] = useState<string | null>(null);

  const enlacesVisibles = useMemo(() => p.enlaces.filter((l) => p.verRechazadas || l.estado !== "rechazado"), [p.enlaces, p.verRechazadas]);

  // Nodos visibles según el filtro: el nodo, y lo que está enlazado a él, para no dejar líneas al aire.
  const visibles = useMemo(() => {
    const todos: Array<{ clave: string; estado: EstadoCuadre }> = [...p.movimientos, ...p.prefacturas, ...p.documentos];
    const out = new Set(todos.filter((n) => pasaFiltro(n.estado, p.filtro)).map((n) => n.clave));
    if (p.filtro === "por_revisar" || p.filtro === "cuadrado") {
      for (const l of enlacesVisibles) {
        const relevante = p.filtro === "por_revisar" ? l.estado === "propuesto" : l.estado === "confirmado";
        if (relevante) [...l.desde, ...l.hacia.map((h) => h.clave)].forEach((k) => out.add(k));
      }
    }
    return out;
  }, [p.movimientos, p.prefacturas, p.documentos, p.filtro, enlacesVisibles]);

  // Ancla de cada prefactura o documento: el movimiento enlazado que está más arriba (o, para una
  // factura sin enlace propio, la prefactura que respalda). Sirve para alinear las filas de la mesa.
  const anclas = useMemo(() => {
    const posMov = new Map(p.movimientos.map((m, i) => [m.clave, i]));
    const out = new Map<string, string>();
    for (const l of enlacesVisibles) {
      if (l.estado === "rechazado") continue;
      const desde = [...l.desde].sort((a, b) => (posMov.get(a) ?? 1e9) - (posMov.get(b) ?? 1e9))[0];
      if (!desde) continue;
      for (const h of l.hacia) {
        const previo = out.get(h.clave);
        if (!previo || (posMov.get(desde) ?? 1e9) < (posMov.get(previo) ?? 1e9)) out.set(h.clave, desde);
      }
    }
    for (const r of p.relaciones) if (!out.has(r.hacia)) out.set(r.hacia, r.desde);
    return out;
  }, [p.movimientos, enlacesVisibles, p.relaciones]);

  const medir = useCallback(() => {
    const base = contenedor.current?.getBoundingClientRect();
    if (!base) return;
    // Alinear: cada tarjeta de los carriles 2 y 3 baja hasta la altura de su ancla (nunca sube).
    // Solo con las líneas a la vista (en angosto los carriles se apilan).
    const conLineas = typeof window !== "undefined" && lineasRef.current !== null && getComputedStyle(lineasRef.current).display !== "none";
    for (const carril of [p.prefacturas, p.documentos]) {
      for (const n of carril) {
        const el = nodos.current.get(n.clave);
        if (el) el.style.marginTop = "";
      }
    }
    if (conLineas) {
      for (const carril of [p.prefacturas, p.documentos]) {
        for (const n of carril) {
          const el = nodos.current.get(n.clave);
          const ancla = anclas.get(n.clave);
          const elAncla = ancla ? nodos.current.get(ancla) : undefined;
          if (!el || !elAncla || !el.isConnected || !elAncla.isConnected) continue;
          const falta = elAncla.getBoundingClientRect().top - el.getBoundingClientRect().top;
          if (falta > 1) el.style.marginTop = `${Math.round(falta)}px`;
        }
      }
    }
    const out: Record<string, Punto> = {};
    for (const [clave, el] of nodos.current) {
      if (!el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      out[clave] = { izq: r.left - base.left, der: r.right - base.left, y: r.top - base.top + r.height / 2 };
    }
    setPuntos(out);
  }, [anclas, p.prefacturas, p.documentos]);

  useLayoutEffect(() => {
    medir();
    const el = contenedor.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => medir());
    obs.observe(el);
    return () => obs.disconnect();
  }, [medir, visibles, p.verRechazadas]);

  // Al elegir una coincidencia (p. ej. desde la lista lateral), si su movimiento no se ve, se lleva a la vista.
  const idElegido = p.seleccion?.tipo === "enlace" ? p.seleccion.id : null;
  useEffect(() => {
    if (!idElegido) return;
    const l = p.enlaces.find((x) => x.id === idElegido);
    const el = l ? nodos.current.get(l.desde[0] ?? "") : undefined;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= window.innerHeight) return;
    const suave = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: suave ? "smooth" : "auto" });
  }, [idElegido, p.enlaces]);

  const registrar = (clave: string) => (el: HTMLElement | null) => {
    if (el) nodos.current.set(clave, el);
    else nodos.current.delete(clave);
  };

  // Foco: el nodo bajo el puntero o lo seleccionado. Lo que no se relaciona se atenúa.
  const foco = useMemo(() => {
    const enlacesFoco = new Set<string>();
    const nodosFoco = new Set<string>();
    const agregarEnlace = (l: EnlaceCuadre) => {
      enlacesFoco.add(l.id);
      l.desde.forEach((k) => nodosFoco.add(k));
      l.hacia.forEach((h) => nodosFoco.add(h.clave));
    };
    const clave = hover ?? (p.seleccion?.tipo === "nodo" ? p.seleccion.clave : null);
    if (clave) {
      nodosFoco.add(clave);
      enlacesVisibles.filter((l) => l.desde.includes(clave) || l.hacia.some((h) => h.clave === clave)).forEach(agregarEnlace);
      for (const r of p.relaciones) {
        if (r.desde === clave || r.hacia === clave) {
          nodosFoco.add(r.desde);
          nodosFoco.add(r.hacia);
        }
      }
    } else if (p.seleccion?.tipo === "enlace") {
      const l = enlacesVisibles.find((x) => x.id === (p.seleccion as { id: string }).id);
      if (l) agregarEnlace(l);
    } else return null;
    return { enlaces: enlacesFoco, nodos: nodosFoco };
  }, [hover, p.seleccion, enlacesVisibles, p.relaciones]);

  function seleccionarNodo(clave: string) {
    const suyos = enlacesVisibles.filter((l) => l.desde.includes(clave) || l.hacia.some((h) => h.clave === clave));
    const primero = suyos.find((l) => l.estado === "propuesto") ?? suyos.find((l) => l.estado === "confirmado") ?? suyos[0];
    p.onSeleccionar(primero ? { tipo: "enlace", id: primero.id } : { tipo: "nodo", clave });
  }

  const enlacesDe = (clave: string) => enlacesVisibles.filter((l) => l.estado !== "rechazado" && (l.desde.includes(clave) || l.hacia.some((h) => h.clave === clave)));
  const etiquetaDe = useMemo(() => {
    const m = new Map<string, string>();
    p.movimientos.forEach((x) => m.set(x.clave, `${x.tipo} ${x.montoTexto} del ${x.fechaTexto}`));
    p.prefacturas.forEach((x) => m.set(x.clave, `Cobro ${x.referencia}`));
    p.documentos.forEach((x) => m.set(x.clave, x.etiqueta));
    return m;
  }, [p.movimientos, p.prefacturas, p.documentos]);

  function nodo({ clave, estado, etiqueta, children }: { clave: string; estado: EstadoCuadre; etiqueta: string; children: ReactNode }) {
    if (!visibles.has(clave)) return null;
    const seleccionado =
      (p.seleccion?.tipo === "nodo" && p.seleccion.clave === clave) ||
      (p.seleccion?.tipo === "enlace" && enlacesVisibles.some((l) => l.id === (p.seleccion as { id: string }).id && (l.desde.includes(clave) || l.hacia.some((h) => h.clave === clave))));
    const atenuado = foco !== null && !foco.nodos.has(clave);
    const conexiones = enlacesDe(clave);
    return (
      <Stack
        key={clave}
        ref={registrar(clave)}
        className={`${estilos.nodo} ${atenuado ? estilos.nodoAtenuado : ""} ${seleccionado ? estilos.nodoResaltado : ""}`}
        onMouseEnter={() => setHover(clave)}
        onMouseLeave={() => setHover(null)}
        onFocus={() => setHover(clave)}
        onBlur={() => setHover(null)}
      >
        <ClickableCard label={`${etiqueta}. Estado: ${estado.replace("_", " ")}. Ver detalle`} onClick={() => seleccionarNodo(clave)} padding={3} elevation={seleccionado ? "med" : "low"}>
          <Stack gap={1.5}>
            {children}
            {conexiones.length > 0 ? (
              <Stack className={estilos.soloAngosto} direction="horizontal" gap={1} wrap="wrap">
                {conexiones.map((l) => {
                  const otros = l.desde.includes(clave) ? l.hacia.map((h) => h.clave) : l.desde;
                  return (
                    <Token key={l.id} size="sm" color={l.estado === "confirmado" ? "green" : "yellow"} icon={<Icon icon="check" />} label={`${l.confianza} % → ${otros.map((k) => etiquetaDe.get(k) ?? "").join(", ")}`} />
                  );
                })}
              </Stack>
            ) : null}
          </Stack>
        </ClickableCard>
      </Stack>
    );
  }

  function carril({ titulo, descripcion, total, children }: { titulo: string; descripcion: string; total: number; children: ReactNode }) {
    return (
      <Stack className={estilos.carril} gap={3}>
        <Stack className={estilos.encabezadoCarril} paddingBlock={2} gap={0.5}>
          <Stack direction="horizontal" gap={2} vAlign="center" hAlign="between">
            <Text weight="semibold">{titulo}</Text>
            <Text type="supporting" className="k-num" hasTabularNumbers>
              {`[ ${total} ]`}
            </Text>
          </Stack>
          <Text type="supporting">{descripcion}</Text>
        </Stack>
        <Stack gap={3}>{children}</Stack>
      </Stack>
    );
  }

  const movs = p.movimientos.filter((m) => visibles.has(m.clave));
  const prefs = p.prefacturas.filter((m) => visibles.has(m.clave));
  const docs = p.documentos.filter((m) => visibles.has(m.clave));

  // ---------------------------------------------------------------- Líneas
  const trazos: ReactNode[] = [];
  const insignias: ReactNode[] = [];
  for (const r of p.relaciones) {
    const a = puntos[r.desde];
    const b = puntos[r.hacia];
    if (!a || !b || !visibles.has(r.desde) || !visibles.has(r.hacia)) continue;
    const c = curva(a.der, a.y, b.izq, b.y);
    const atenuada = foco !== null && !(foco.nodos.has(r.desde) && foco.nodos.has(r.hacia));
    trazos.push(<path key={`rel-${r.desde}-${r.hacia}`} d={c.d} className={`${estilos.linea} ${estilos.lineaRelacion} ${atenuada ? estilos.lineaAtenuada : ""}`} />);
  }
  for (const l of enlacesVisibles) {
    const seleccionado = p.seleccion?.tipo === "enlace" && p.seleccion.id === l.id;
    const atenuada = foco !== null && !foco.enlaces.has(l.id);
    let primera = true;
    for (const desde of l.desde) {
      for (const h of l.hacia) {
        const a = puntos[desde];
        const b = puntos[h.clave];
        if (!a || !b || !visibles.has(desde) || !visibles.has(h.clave)) continue;
        // De izquierda a derecha, sea cual sea el carril.
        const [x1, y1, x2, y2] = a.der <= b.izq ? [a.der, a.y, b.izq, b.y] : [b.der, b.y, a.izq, a.y];
        const c = curva(x1, y1, x2, y2);
        const clase = `${estilos.linea} ${claseLinea(l)} ${atenuada ? estilos.lineaAtenuada : ""} ${seleccionado ? estilos.lineaSeleccionada : ""} ${p.cosidos.has(l.id) && l.estado === "confirmado" ? estilos.lineaCosiendo : ""}`;
        trazos.push(
          <g key={`${l.id}-${desde}-${h.clave}`}>
            <path d={c.d} className={clase} strokeWidth={grosor(l.confianza)} pathLength={p.cosidos.has(l.id) && l.estado === "confirmado" ? 1 : undefined} />
            <path
              d={c.d}
              className={estilos.lineaZona}
              onClick={() => p.onSeleccionar({ tipo: "enlace", id: l.id })}
              onMouseEnter={() => setHover(desde)}
              onMouseLeave={() => setHover(null)}
            >
              <title>{`${l.confianza} % · ${l.nivelEtiqueta} · ${l.estadoEtiqueta}`}</title>
            </path>
          </g>,
        );
        if (primera) {
          primera = false;
          const stroke = l.estado === "rechazado" ? "var(--color-text-secondary)" : l.nivel === "revision" && l.estado !== "confirmado" ? "var(--color-warning)" : "var(--color-accent)";
          insignias.push(
            <g key={`ins-${l.id}`} className={`${estilos.insignia} ${atenuada ? estilos.lineaAtenuada : ""}`} onClick={() => p.onSeleccionar({ tipo: "enlace", id: l.id })}>
              <circle cx={c.mx} cy={c.my} r={15} className={estilos.puntoConfianza} stroke={stroke} />
              <text x={c.mx} y={c.my + 4} textAnchor="middle" className={estilos.textoConfianza}>
                {l.estado === "confirmado" ? "✓" : String(l.confianza)}
              </text>
            </g>,
          );
        }
      }
    }
  }

  return (
    <Stack ref={contenedor} className={estilos.tablero}>
      <svg ref={lineasRef} className={estilos.lineas} aria-hidden="true" focusable="false">
        {trazos}
        {insignias}
      </svg>
      <Stack className={estilos.carriles}>
        {carril({ titulo: "Movimientos del banco", descripcion: "Tu cartola: abonos y cargos.", total: movs.length, children: (<>
          {movs.length === 0 ? <Text type="supporting">Nada en este filtro.</Text> : null}
          {movs.map((m) =>
            nodo({ clave: m.clave, estado: m.estado, etiqueta: `${m.tipo} de ${m.montoTexto} del ${m.fechaTexto}`, children: (<>
              <Stack direction="horizontal" hAlign="between" vAlign="center" gap={2}>
                <Text weight="semibold" className="k-num" hasTabularNumbers>
                  {`${m.monto > 0 ? "+" : "−"} ${m.montoTexto}`}
                </Text>
                <TokenEstado estado={m.estado} />
              </Stack>
              <Text maxLines={2}>{m.glosa}</Text>
              {m.glosaSospechosa ? <Token size="sm" color="red" icon={<Icon icon="warning" />} label="Glosa con instrucciones: es solo dato" /> : null}
              <Text type="supporting" className="k-num" hasTabularNumbers maxLines={1}>
                {`${m.fechaTexto} · ${m.banco} · ${ORIGEN_MOVIMIENTO[m.origen]}`}
              </Text>
            </>) }),
          )}
        </>) })}

        {carril({ titulo: "Prefacturas y cobros", descripcion: "Links de cobro de Payku y su prefactura.", total: prefs.length, children: (<>
          {prefs.length === 0 ? <Text type="supporting">Nada en este filtro.</Text> : null}
          {prefs.map((c) =>
            nodo({ clave: c.clave, estado: c.estado, etiqueta: `${c.origenEtiqueta} ${c.referencia} por ${c.montoTexto}`, children: (<>
              <Stack direction="horizontal" hAlign="between" vAlign="center" gap={2}>
                <Text weight="semibold" className="k-num" hasTabularNumbers>
                  {c.montoTexto}
                </Text>
                <TokenEstado estado={c.estado} />
              </Stack>
              <Text maxLines={2}>{c.asunto}</Text>
              <Stack direction="horizontal" gap={1} wrap="wrap">
                <Token size="sm" color={c.esPrefactura ? "teal" : "gray"} label={c.origenEtiqueta} />
                <Token size="sm" color="default" label={c.estadoCobro} />
              </Stack>
              <Text type="supporting" className="k-num" hasTabularNumbers maxLines={1}>
                {`${c.referencia} · ${c.fechaTexto}${c.pagador ? ` · ${c.pagador}` : ""}`}
              </Text>
            </>) }),
          )}
        </>) })}

        {carril({ titulo: "Facturas y boletas", descripcion: "Del SII (RCV) y tus boletas de honorarios.", total: docs.length, children: (<>
          {docs.length === 0 ? <Text type="supporting">Nada en este filtro.</Text> : null}
          {docs.map((d) =>
            nodo({ clave: d.clave, estado: d.estado, etiqueta: `${d.etiqueta} de ${d.contraparte} por ${d.totalTexto}`, children: (<>
              <Stack direction="horizontal" hAlign="between" vAlign="center" gap={2}>
                <Text weight="semibold" className="k-num" hasTabularNumbers>
                  {d.totalTexto}
                </Text>
                <TokenEstado estado={d.estado} />
              </Stack>
              <Text maxLines={1}>{d.etiqueta}</Text>
              <Text type="supporting" maxLines={1}>
                {d.contraparte}
              </Text>
              <Stack direction="horizontal" gap={1} wrap="wrap">
                <Token size="sm" color={d.direccion === "emitido" ? "teal" : "gray"} label={d.sentidoTexto} />
                {d.saldo > 0 && d.saldo !== d.total ? <Token size="sm" color="yellow" label={`Saldo ${d.saldoTexto}`} /> : null}
              </Stack>
              <Text type="supporting" className="k-num" hasTabularNumbers maxLines={1}>
                {`${d.fechaTexto} · ${d.fuente}`}
              </Text>
            </>) }),
          )}
        </>) })}
      </Stack>
    </Stack>
  );
}
