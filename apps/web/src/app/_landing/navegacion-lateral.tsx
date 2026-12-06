"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { Icon } from "@astryxdesign/core/Icon";
import estilos from "./navegacion-lateral.module.css";

/** Secciones del riel, en el orden de la página (ids de las anclas). */
const SECCIONES = [
  { id: "inicio", etiqueta: "Inicio" },
  { id: "freelancers", etiqueta: "Freelancers" },
  { id: "pymes", etiqueta: "Pymes" },
  { id: "agentes", etiqueta: "Agentes" },
  { id: "que-es", etiqueta: "Qué es" },
  { id: "como-funciona", etiqueta: "Cómo funciona" },
  { id: "seguridad", etiqueta: "Seguridad" },
  { id: "guias", etiqueta: "Guías" },
  { id: "empezar", etiqueta: "Empezar" },
] as const;

/** Línea de lectura: una sección está activa cuando su inicio pasó el 40 % de la pantalla. */
const LINEA_LECTURA = 0.4;

function seccionActual(): number {
  const linea = window.innerHeight * LINEA_LECTURA;
  let actual = 0;
  SECCIONES.forEach((s, i) => {
    const el = document.getElementById(s.id);
    if (el && el.getBoundingClientRect().top <= linea) actual = i;
  });
  // Al llegar al final de la página, la última sección queda activa aunque sea corta.
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) actual = SECCIONES.length - 1;
  return actual;
}

/**
 * Riel de navegación vertical (lado derecho, solo en pantallas anchas): un
 * "libro contable" con una marca por sección y flechas para ir a la anterior o
 * a la siguiente. La línea de match aqua se desliza a la sección que estás
 * leyendo; el riel se llena con el progreso del scroll (CSS puro) y, al pasar el
 * puntero o con el teclado, aparecen los nombres.
 */
export function NavegacionLateral() {
  const [activa, setActiva] = useState(0);

  // Sección activa según el scroll (con requestAnimationFrame: una lectura por cuadro).
  useEffect(() => {
    let marco = 0;
    const medir = () => {
      cancelAnimationFrame(marco);
      marco = requestAnimationFrame(() => setActiva(seccionActual()));
    };
    medir();
    window.addEventListener("scroll", medir, { passive: true });
    window.addEventListener("resize", medir);
    return () => {
      cancelAnimationFrame(marco);
      window.removeEventListener("scroll", medir);
      window.removeEventListener("resize", medir);
    };
  }, []);

  const irA = (indice: number) => {
    const s = SECCIONES[indice];
    const destino = s ? document.getElementById(s.id) : null;
    if (!s || !destino) return false;
    const reducido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    destino.scrollIntoView({ behavior: reducido ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${s.id}`);
    setActiva(indice);
    return true;
  };

  const anterior = activa > 0 ? SECCIONES[activa - 1] : null;
  const siguiente = activa < SECCIONES.length - 1 ? SECCIONES[activa + 1] : null;

  return (
    <nav aria-label="Secciones de la página" className={estilos.riel}>
      <button
        type="button"
        className={estilos.flecha}
        onClick={() => irA(activa - 1)}
        disabled={!anterior}
        aria-label={anterior ? `Ir a la sección anterior: ${anterior.etiqueta}` : "Ya estás en la primera sección"}
      >
        <Icon icon="arrowUp" size="sm" />
      </button>

      <div className={estilos.cuerpo}>
        <span className={estilos.pista} aria-hidden>
          <span className={estilos.progreso} />
        </span>
        {/* La línea de match: se desliza a la marca de la sección activa. */}
        <span className={estilos.match} aria-hidden style={{ "--indice": activa } as CSSProperties} />
        <ol className={estilos.lista}>
          {SECCIONES.map((s, i) => (
            <li key={s.id} className={estilos.item}>
              <a
                href={`#${s.id}`}
                onClick={(e) => {
                  if (irA(i)) e.preventDefault();
                }}
                aria-current={i === activa ? "true" : undefined}
                className={estilos.enlace}
              >
                <span className={estilos.etiqueta}>{s.etiqueta}</span>
                <span className={estilos.numero} aria-hidden>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className={estilos.marca} aria-hidden />
              </a>
            </li>
          ))}
        </ol>
      </div>

      <button
        type="button"
        className={estilos.flecha}
        onClick={() => irA(activa + 1)}
        disabled={!siguiente}
        aria-label={siguiente ? `Ir a la sección siguiente: ${siguiente.etiqueta}` : "Ya estás en la última sección"}
      >
        <Icon icon="arrowDown" size="sm" />
      </button>
    </nav>
  );
}
