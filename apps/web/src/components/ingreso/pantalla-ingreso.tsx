"use client";

import { useSyncExternalStore, useState } from "react";
import { LogoKuadrai } from "@/app/_landing/logo-kuadrai";
import estilos from "./pantalla-ingreso.module.css";

/**
 * Pantalla del logo entre el login y la app.
 *
 * - En el login (`fase="entra"`): el logo llega, se dibuja la línea de match y
 *   los corchetes se cierran sobre ella ("cuadre"). El login espera
 *   `DURACION_INGRESO_MS` y navega.
 * - En la app (`<SalidaIngreso />`): si el login dejó la marca en
 *   sessionStorage, la misma pantalla aparece quieta y se desvanece sobre la
 *   página, para que el cambio no sea un corte.
 */

/** Lo que dura la animación del cuadre antes de navegar (ver logo.module.css). */
export const DURACION_INGRESO_MS = 1250;
const MARCA = "kuadrai:ingreso";

/** Marca que la próxima carga de la app viene de un login (la lee `SalidaIngreso`). */
export function marcarIngreso(): void {
  try {
    sessionStorage.setItem(MARCA, "1");
  } catch {
    // Sin sessionStorage (modo privado estricto): la app entra sin desvanecer.
  }
}

/** Espera el cuadre, o casi nada si la persona pidió menos movimiento. */
export function esperarIngreso(): Promise<void> {
  const reducido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return new Promise((r) => setTimeout(r, reducido ? 150 : DURACION_INGRESO_MS));
}

export function PantallaIngreso({ fase, onFin }: { fase: "entra" | "sale"; onFin?: () => void }) {
  return (
    <div
      className={`${estilos.pantalla} ${fase === "sale" ? estilos.sale : ""}`}
      role="status"
      aria-live="polite"
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) onFin?.();
      }}
    >
      <LogoKuadrai alto={72} entrada={fase === "entra"} cuadra etiqueta="kuadrAI" />
      <p className={estilos.lema}>{fase === "entra" ? "Cuadrando tus cifras…" : "Listo"}</p>
    </div>
  );
}

const suscribir = () => () => undefined;
const leerMarca = () => {
  try {
    return sessionStorage.getItem(MARCA) === "1";
  } catch {
    return false;
  }
};

/** En la app: desvanece la pantalla del logo si se llegó desde el login. */
export function SalidaIngreso() {
  // useSyncExternalStore: en el servidor y al hidratar es `false`; en el cliente lee la marca sin desajustes.
  const vieneDelLogin = useSyncExternalStore(suscribir, leerMarca, () => false);
  const [terminado, setTerminado] = useState(false);
  if (!vieneDelLogin || terminado) return null;
  return (
    <PantallaIngreso
      fase="sale"
      onFin={() => {
        try {
          sessionStorage.removeItem(MARCA);
        } catch {
          // Nada que limpiar.
        }
        setTerminado(true);
      }}
    />
  );
}
