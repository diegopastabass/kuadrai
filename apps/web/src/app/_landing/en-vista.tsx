"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Stack } from "@astryxdesign/core/Stack";

/**
 * Marca `data-visible="true"` cuando el bloque entra en pantalla (una sola vez),
 * para que el CSS dibuje líneas e íconos. El contenido está visible y usable
 * desde el principio: solo se anima la decoración. El atributo se pone directo
 * en el DOM (React no lo controla), sin re-render.
 */
export function EnVista({ children, className, gap = 10 }: { children: ReactNode; className?: string; gap?: 0 | 4 | 6 | 8 | 10 }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mostrar = () => el.setAttribute("data-visible", "true");
    if (typeof IntersectionObserver === "undefined") {
      mostrar();
      return;
    }
    const obs = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((e) => e.isIntersecting)) {
          mostrar();
          obs.disconnect();
        }
      },
      { rootMargin: "0px 0px -15% 0px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <Stack ref={ref} gap={gap} className={className}>
      {children}
    </Stack>
  );
}
