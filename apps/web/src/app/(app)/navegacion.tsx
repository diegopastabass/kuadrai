"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { Rol } from "@kuadrai/shared";
import { LogoKuadrai } from "@/app/_landing/logo-kuadrai";
import { BotonCerrarSesion } from "./dashboard/boton-cerrar-sesion";
import { IconoApp, type NombreIcono } from "./iconos-app";
import estilos from "./navegacion.module.css";

/** Áreas de la app por grupo. Agregar aquí cada área nueva. */
const GRUPOS: ReadonlyArray<{ titulo: string; areas: ReadonlyArray<{ href: string; etiqueta: string; icono: NombreIcono }> }> = [
  {
    titulo: "General",
    areas: [
      { href: "/dashboard", etiqueta: "Inicio", icono: "inicio" },
      { href: "/mis-cuentas", etiqueta: "Mis cuentas", icono: "cuentas" },
      { href: "/alertas", etiqueta: "Alertas", icono: "alertas" },
    ],
  },
  {
    titulo: "Cobrar",
    areas: [
      { href: "/cobros", etiqueta: "Cobros", icono: "cobros" },
      { href: "/ventas", etiqueta: "Ventas", icono: "ventas" },
      { href: "/fiado", etiqueta: "Fiado", icono: "fiado" },
      { href: "/cuenta-cobro", etiqueta: "Cuenta para recibir pagos", icono: "banco" },
    ],
  },
  {
    titulo: "SII y boletas",
    areas: [
      { href: "/documentos", etiqueta: "Documentos SII", icono: "documentos" },
      { href: "/honorarios", etiqueta: "Honorarios", icono: "honorarios" },
      { href: "/boletas/nueva", etiqueta: "Preparar boleta", icono: "boleta" },
      { href: "/copiloto", etiqueta: "Copiloto tributario", icono: "copiloto" },
    ],
  },
  {
    titulo: "Cuadrar y pagar",
    areas: [
      { href: "/conciliacion", etiqueta: "Conciliación", icono: "conciliacion" },
      { href: "/pagos", etiqueta: "Pagos por aprobar", icono: "pagos" },
      { href: "/finanzas-abiertas", etiqueta: "Finanzas abiertas", icono: "finanzas" },
    ],
  },
];

const NOMBRE_ROL: Record<Rol, string> = { freelancer: "Freelancer", pyme: "Pyme", contador: "Contador" };

/** ¿La ruta actual está dentro del área? ("/honorarios/abc" activa "Honorarios"). */
const enArea = (ruta: string, href: string) => ruta === href || ruta.startsWith(`${href}/`);

/**
 * Menú lateral de la app. En pantallas anchas es una columna fija con grupos;
 * bajo 900 px pasa a una barra arriba con las secciones en fila deslizable.
 * El fondo oscuro de la sección activa se desliza de un ítem a otro.
 */
export function NavegacionApp({ nombre, roles }: { nombre: string; roles: readonly Rol[] }) {
  const ruta = usePathname();
  const lista = useRef<HTMLUListElement>(null);
  const pista = useRef<HTMLDivElement>(null);
  const [marca, setMarca] = useState<CSSProperties>({ opacity: 0 });
  const [bordes, setBordes] = useState({ inicio: true, fin: true });
  const [menuAbierto, setMenuAbierto] = useState(false);
  const usuario = useRef<HTMLDivElement>(null);
  const botonUsuario = useRef<HTMLButtonElement>(null);

  const rol = roles.map((r) => NOMBRE_ROL[r]).join(" · ") || "Sin rol";
  const inicial = (nombre.trim()[0] ?? "k").toUpperCase();

  const vertical = () => (lista.current ? getComputedStyle(lista.current).flexDirection === "column" : true);

  const medirBordes = useCallback(() => {
    const p = pista.current;
    if (!p) return;
    const v = vertical();
    const pos = v ? p.scrollTop : p.scrollLeft;
    const max = v ? p.scrollHeight - p.clientHeight : p.scrollWidth - p.clientWidth;
    setBordes({ inicio: pos <= 2, fin: pos >= max - 2 });
  }, []);

  // Mueve la marca a la sección activa y la deja a la vista.
  const moverMarca = useCallback(
    (desplazar: boolean) => {
      const a = lista.current?.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
      const p = pista.current;
      if (!a || !p) {
        setMarca({ opacity: 0 });
        return;
      }
      setMarca({ width: a.offsetWidth, height: a.offsetHeight, transform: `translate(${a.offsetLeft}px, ${a.offsetTop}px)` });
      if (!desplazar) return;
      const suave = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      if (vertical()) p.scrollTo({ top: a.offsetTop + a.offsetHeight / 2 - p.clientHeight / 2, behavior: suave });
      else p.scrollTo({ left: a.offsetLeft + a.offsetWidth / 2 - p.clientWidth / 2, behavior: suave });
    },
    [],
  );

  useLayoutEffect(() => {
    moverMarca(true);
  }, [ruta, moverMarca]);

  useEffect(() => {
    const alCambiar = () => {
      moverMarca(false);
      medirBordes();
    };
    alCambiar();
    window.addEventListener("resize", alCambiar);
    void document.fonts?.ready.then(alCambiar);
    return () => window.removeEventListener("resize", alCambiar);
  }, [moverMarca, medirBordes]);

  // Menú de usuario: se cierra con Escape o al hacer clic fuera.
  useEffect(() => {
    if (!menuAbierto) return;
    const fuera = (e: MouseEvent) => {
      if (!usuario.current?.contains(e.target as Node)) setMenuAbierto(false);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuAbierto(false);
        botonUsuario.current?.focus();
      }
    };
    document.addEventListener("click", fuera);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("click", fuera);
      document.removeEventListener("keydown", escape);
    };
  }, [menuAbierto]);

  const desplazar = (dir: 1 | -1) => {
    const p = pista.current;
    if (!p) return;
    const suave = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (vertical()) p.scrollBy({ top: dir * p.clientHeight * 0.6, behavior: suave });
    else p.scrollBy({ left: dir * p.clientWidth * 0.7, behavior: suave });
  };

  // Flechas, Inicio y Fin recorren las secciones.
  const alTeclear = (e: KeyboardEvent<HTMLUListElement>) => {
    const paso = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (!paso && e.key !== "Home" && e.key !== "End") return;
    const enlaces = [...(lista.current?.querySelectorAll<HTMLAnchorElement>("a") ?? [])];
    const i = enlaces.indexOf(document.activeElement as HTMLAnchorElement);
    if (i < 0) return;
    e.preventDefault();
    const j = e.key === "Home" ? 0 : e.key === "End" ? enlaces.length - 1 : (i + (paso ?? 0) + enlaces.length) % enlaces.length;
    enlaces[j]?.focus();
    enlaces[j]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return (
    <header className={estilos.barra}>
      <Link href="/dashboard" className={estilos.logo} aria-label="kuadrAI, ir a Inicio">
        <LogoKuadrai alto={30} etiqueta="" />
      </Link>

      <nav className={estilos.slider} aria-label="Secciones de kuadrAI">
        <button type="button" className={estilos.flecha} data-oculta={bordes.inicio || undefined} onClick={() => desplazar(-1)} aria-label="Ver secciones anteriores" tabIndex={-1}>
          <IconoApp nombre="arriba" tamano={16} grosor={2} />
        </button>
        <div ref={pista} className={estilos.pista} onScroll={medirBordes}>
          <ul ref={lista} className={estilos.lista} onKeyDown={alTeclear}>
            <li aria-hidden className={estilos.marca} style={marca} />
            {GRUPOS.map((g) => [
              <li key={g.titulo} aria-hidden className={estilos.grupo}>
                {g.titulo}
              </li>,
              ...g.areas.map((a) => (
                <li key={a.href}>
                  <Link href={a.href} className={estilos.enlace} aria-current={enArea(ruta, a.href) ? "page" : undefined}>
                    <IconoApp nombre={a.icono} />
                    {a.etiqueta}
                  </Link>
                </li>
              )),
            ])}
          </ul>
        </div>
        <button type="button" className={estilos.flecha} data-oculta={bordes.fin || undefined} onClick={() => desplazar(1)} aria-label="Ver más secciones" tabIndex={-1}>
          <IconoApp nombre="abajo" tamano={16} grosor={2} />
        </button>
      </nav>

      <div ref={usuario} className={estilos.usuario}>
        <button
          ref={botonUsuario}
          type="button"
          className={estilos.botonUsuario}
          aria-haspopup="true"
          aria-expanded={menuAbierto}
          aria-controls="menu-usuario"
          aria-label={`Cuenta de ${nombre || "tu usuario"}, rol ${rol}`}
          onClick={() => setMenuAbierto((v) => !v)}
        >
          <span className={estilos.avatar} aria-hidden>
            {inicial}
          </span>
          <span className={estilos.quien} aria-hidden>
            <b>{nombre || "Tu cuenta"}</b>
            <small>{rol}</small>
          </span>
          <IconoApp nombre="arriba" tamano={16} grosor={2} />
        </button>
        {menuAbierto && (
          // Al elegir un enlace del menú, se cierra.
          <div id="menu-usuario" className={estilos.menu} onClick={(e) => (e.target as HTMLElement).closest("a") && setMenuAbierto(false)}>
            <p>
              Sesión iniciada como <b>{nombre || "tu usuario"}</b>, con rol {rol}.
            </p>
            <Link href="/mis-cuentas">Mis cuentas</Link>
            <Link href="/cuenta-cobro">Cuenta para recibir pagos</Link>
            <Link href="/alertas">Alertas de seguridad</Link>
            <hr />
            <BotonCerrarSesion />
          </div>
        )}
      </div>
    </header>
  );
}
