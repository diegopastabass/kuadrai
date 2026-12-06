"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import estilos from "./landing.module.css";

type Estado = "cuadrado" | "pendiente" | "riesgo" | "listo";
type EstadoFila = Estado | "verificando";

const ESTADOS: Record<EstadoFila, { etiqueta: string; color: "green" | "yellow" | "red" | "teal" | "gray"; icono: "success" | "clock" | "warning" | "check" | "search" }> = {
  verificando: { etiqueta: "Verificando", color: "gray", icono: "search" },
  cuadrado: { etiqueta: "Cuadrado", color: "green", icono: "success" },
  pendiente: { etiqueta: "Pendiente", color: "yellow", icono: "clock" },
  riesgo: { etiqueta: "En riesgo", color: "red", icono: "warning" },
  listo: { etiqueta: "Listo para pagar", color: "teal", icono: "check" },
};

interface Movimiento {
  quien: string;
  detalle: string;
  nota?: string;
  final: Estado;
}

/** Movimientos de ejemplo, 100 % ficticios. Los cuatro primeros son los del primer cuadro. */
const MOVIMIENTOS: readonly Movimiento[] = [
  { quien: "Transferencia de Constructora Sur", detalle: "$238.000 · Ref. KUA-7Q2M9P", final: "cuadrado" },
  { quien: "Abono de M. Rojas", detalle: "$18.000 · sin referencia", nota: "¿Corresponde a la factura 1043?", final: "pendiente" },
  { quien: "Comprobante recibido por WhatsApp", detalle: "$450.000", nota: "No aparece en tu cartola", final: "riesgo" },
  { quien: "Boleta de honorarios de Diego", detalle: "$216.112 líquido", nota: "3 días confirmados por el cliente", final: "listo" },
  { quien: "Pago con link de la Sra. Ana", detalle: "$36.000 · Ref. KUA-3TR8XA", final: "cuadrado" },
  { quien: "Abono de Don Luis", detalle: "$12.000 · libreta de fiado", nota: "Saldo al día", final: "cuadrado" },
  { quien: "Cobro de Ferretería Sur", detalle: "$120.000", nota: "Mismo monto hace 2 horas", final: "riesgo" },
  { quien: "Transferencia de Panadería Sol", detalle: "$54.900 · Ref. KUA-Q4M2LD", final: "cuadrado" },
  { quien: "Abono de Estudio Norte", detalle: "$85.000 · sin referencia", nota: "Calza con 2 facturas: elige una", final: "pendiente" },
  { quien: "Pago con link de Camila", detalle: "$72.500 · Ref. KUA-8HN5RW", final: "cuadrado" },
];

/** Alto fijo de cada fila: así la lista baja exactamente una fila al entrar un movimiento. */
const ALTO_FILA = 76;
const VISIBLES = 4;
/** Cada cuánto llega un movimiento, y cuánto tarda en resolverse. */
const CADA_MS = 3600;
const RESUELVE_MS = 1400;
/** Primer movimiento nuevo: después de que terminan los sellos de la entrada del hero. */
const PRIMERO_MS = 3400;
const MOVIMIENTOS_INICIALES = 37;

interface Fila {
  id: number;
  mov: Movimiento;
  estado: EstadoFila;
}

const FILAS_INICIALES: Fila[] = MOVIMIENTOS.slice(0, VISIBLES).map((mov, id) => ({ id, mov, estado: mov.final }));
const CLASE_SELLO_INICIAL = [estilos.sello1, estilos.sello2, estilos.sello3, estilos.sello4];

/**
 * La "mesa de cuadre" del hero: un ejemplo en vivo de cómo kuadrAI cuadra los
 * movimientos. Es explicativa (marketing, se ve una vez por visita), no un dato
 * real. Movimiento:
 *  - al cargar, la tarjeta entra una vez y cada estado se sella en orden;
 *  - luego, cada 3,6 s llega un movimiento arriba ("Verificando"), la lista baja
 *    una fila (transform, ease-out) y a los 1,4 s se resuelve con su sello;
 *  - se pausa con el puntero o el foco encima (para leer), con la pestaña oculta
 *    o fuera de pantalla, y no corre con prefers-reduced-motion.
 */
export function MesaDeCuadre() {
  const [filas, setFilas] = useState<Fila[]>(FILAS_INICIALES);
  const [total, setTotal] = useState(MOVIMIENTOS_INICIALES);
  const [redibujos, setRedibujos] = useState(0);
  const listaRef = useRef<HTMLElement>(null);
  const tarjetaRef = useRef<HTMLElement>(null);
  const siguiente = useRef(VISIBLES);
  const pausas = useRef({ puntero: false, oculta: false, fuera: false });
  const primeraId = filas[0]?.id ?? 0;

  // Bucle: llega un movimiento, se resuelve, y así. Si está en pausa, reintenta pronto.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let reloj: ReturnType<typeof setTimeout>;
    let resolver: ReturnType<typeof setTimeout> | undefined;
    const enPausa = () => pausas.current.puntero || pausas.current.oculta || pausas.current.fuera;

    const llega = () => {
      if (enPausa()) {
        reloj = setTimeout(llega, 600);
        return;
      }
      const id = siguiente.current++;
      const mov = MOVIMIENTOS[id % MOVIMIENTOS.length]!;
      setFilas((prev) => [{ id, mov, estado: "verificando" as const }, ...prev].slice(0, VISIBLES + 1));
      setTotal((t) => t + 1);
      resolver = setTimeout(() => {
        setFilas((prev) => prev.map((f) => (f.id === id ? { ...f, estado: mov.final } : f)));
        if (mov.final === "cuadrado") setRedibujos((n) => n + 1);
      }, RESUELVE_MS);
      reloj = setTimeout(llega, CADA_MS);
    };

    reloj = setTimeout(llega, PRIMERO_MS);
    const alCambiarVisibilidad = () => {
      pausas.current.oculta = document.visibilityState === "hidden";
    };
    document.addEventListener("visibilitychange", alCambiarVisibilidad);
    const tarjeta = tarjetaRef.current;
    const obs =
      typeof IntersectionObserver !== "undefined" && tarjeta
        ? new IntersectionObserver(([e]) => {
            pausas.current.fuera = !e?.isIntersecting;
          })
        : null;
    if (obs && tarjeta) obs.observe(tarjeta);
    return () => {
      clearTimeout(reloj);
      if (resolver) clearTimeout(resolver);
      document.removeEventListener("visibilitychange", alCambiarVisibilidad);
      obs?.disconnect();
    };
  }, []);

  // Al llegar un movimiento, la lista baja una fila: se anima desde una fila más
  // arriba hasta su lugar (FLIP con WAAPI, solo transform y opacity).
  useLayoutEffect(() => {
    const lista = listaRef.current;
    if (!lista || primeraId < VISIBLES) return;
    lista.animate([{ transform: `translateY(-${ALTO_FILA}px)` }, { transform: "translateY(0)" }], {
      duration: 520,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
    lista.firstElementChild?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: "ease-out" });
  }, [primeraId]);

  const visibles = filas.slice(0, VISIBLES);
  const cuadrados = visibles.filter((f) => f.estado === "cuadrado").length;
  const alEntrar = () => {
    pausas.current.puntero = true;
  };
  const alSalir = () => {
    pausas.current.puntero = false;
  };

  return (
    <Stack ref={tarjetaRef} onMouseEnter={alEntrar} onMouseLeave={alSalir} onFocus={alEntrar} onBlur={alSalir}>
      <Card padding={0} elevation="med" width="100%">
        <Stack direction="horizontal" hAlign="between" vAlign="center" gap={3} paddingInline={5} paddingBlock={4} wrap="wrap">
          <Stack gap={0.5}>
            <Text type="label">Mesa de cuadre</Text>
            <Stack direction="horizontal" gap={2} vAlign="center">
              <Stack className={estilos.enVivo} aria-hidden />
              <Text type="supporting" className="k-num" hasTabularNumbers>{`Ejemplo en vivo · ${total} movimientos hoy`}</Text>
            </Stack>
          </Stack>
          <Text className="k-num" type="supporting" hasTabularNumbers>
            {`[ ${cuadrados} / ${VISIBLES} cuadrados ]`}
          </Text>
        </Stack>
        <Stack paddingInline={5}>
          {/* Se vuelve a dibujar cada vez que un movimiento queda cuadrado. */}
          <Stack key={redibujos} className={redibujos === 0 ? estilos.lineaCuadre : estilos.lineaRedibujo} />
        </Stack>
        <Divider />
        <Stack className={estilos.ventanaMesa} aria-label="Movimientos de ejemplo">
          <Stack ref={listaRef}>
            {filas.map((f, i) => {
              const e = ESTADOS[f.estado];
              const inicial = f.id < VISIBLES && f.estado === f.mov.final;
              return (
                <Stack
                  key={f.id}
                  direction="horizontal"
                  gap={3}
                  hAlign="between"
                  vAlign="center"
                  paddingInline={5}
                  className={estilos.filaMesa}
                  aria-hidden={i >= VISIBLES}
                >
                  <Stack gap={0.5} className="min-w-0">
                    <Text weight="medium" maxLines={1}>
                      {f.mov.quien}
                    </Text>
                    <Text type="supporting" className="k-num" hasTabularNumbers maxLines={1}>
                      {f.mov.detalle}
                    </Text>
                    <Text type="supporting" maxLines={1}>
                      {f.mov.nota ?? " "}
                    </Text>
                  </Stack>
                  {/* key por estado: al resolverse, el sello entra de nuevo. */}
                  <Stack key={f.estado} className={`${estilos.sello} ${inicial ? (CLASE_SELLO_INICIAL[f.id] ?? "") : ""}`}>
                    <Token label={e.etiqueta} color={e.color} size="sm" icon={<Icon icon={e.icono} />} />
                  </Stack>
                </Stack>
              );
            })}
          </Stack>
        </Stack>
      </Card>
    </Stack>
  );
}
