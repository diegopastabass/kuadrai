"use client";

import { useEffect, useRef, useState } from "react";
import { Text } from "@astryxdesign/core/Text";
import estilos from "./landing.module.css";

type Formato = "porcentaje" | "pesos";

const formatear = (n: number, formato: Formato) =>
  formato === "pesos"
    ? `$${Math.round(n).toLocaleString("es-CL")}`
    : `${n.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;

/**
 * Cifra que se cuenta desde cero cuando entra en pantalla (una vez, 900 ms con
 * ease-out). El HTML del servidor ya trae el valor final: sin JavaScript, con
 * movimiento reducido o antes de verse, siempre se lee el número correcto.
 * Números tabulares en JetBrains Mono: al contar, el ancho de cada dígito no salta.
 */
export function CifraAnimada({ valor, formato }: { valor: number; formato: Formato }) {
  const ref = useRef<HTMLElement>(null);
  const [mostrado, setMostrado] = useState(valor);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let marco = 0;
    const obs = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        obs.disconnect();
        const inicio = performance.now();
        const paso = (ahora: number) => {
          const t = Math.min(1, (ahora - inicio) / 900);
          const suave = 1 - Math.pow(1 - t, 4); // ease-out
          setMostrado(valor * suave);
          if (t < 1) marco = requestAnimationFrame(paso);
        };
        marco = requestAnimationFrame(paso);
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
      cancelAnimationFrame(marco);
    };
  }, [valor]);

  return (
    <Text ref={ref} className={estilos.cifra} aria-label={formatear(valor, formato)}>
      {formatear(mostrado, formato)}
    </Text>
  );
}
