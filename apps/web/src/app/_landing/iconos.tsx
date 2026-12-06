import estilos from "./landing.module.css";

/**
 * Íconos de la landing dibujados con trazo (se dibujan al entrar en pantalla,
 * dentro de un <EnVista>). Decorativos: aria-hidden, el texto de al lado explica.
 */
const t = (...clases: string[]) => clases.join(" ");

/** Concepto 1 de la marca: corchetes debe/haber unidos por la línea de match. */
export function IconoCuadre() {
  return (
    <svg width="44" height="44" viewBox="0 0 100 100" aria-hidden="true">
      <path className={t(estilos.trazo, estilos.tinta, estilos.r0)} pathLength={1} d="M34 14H18v72h16" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      <path className={t(estilos.trazo, estilos.tinta, estilos.r1)} pathLength={1} d="M66 14h16v72H66" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      <path className={t(estilos.trazo, estilos.acento, estilos.r3)} pathLength={1} d="M34 50h32" strokeWidth="11" strokeLinecap="round" />
    </svg>
  );
}

/** Un cobro que sale con su link. */
export function IconoCobro() {
  return (
    <svg width="44" height="44" viewBox="0 0 100 100" aria-hidden="true">
      <rect className={t(estilos.trazo, estilos.tinta, estilos.r0)} pathLength={1} x="10" y="22" width="56" height="56" rx="8" strokeWidth="10" />
      <path className={t(estilos.trazo, estilos.tinta, estilos.r1)} pathLength={1} d="M24 42h28M24 58h16" strokeWidth="9" strokeLinecap="round" />
      <path className={t(estilos.trazo, estilos.acento, estilos.r3)} pathLength={1} d="M62 50h28M78 36l14 14-14 14" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Barras que crecen: retención, líquido y bolsa de impuestos. */
export function IconoCopiloto() {
  return (
    <svg width="44" height="44" viewBox="0 0 100 100" aria-hidden="true">
      <rect className={t(estilos.barra, estilos.tintaRelleno, estilos.r0)} x="12" y="46" width="18" height="44" rx="3" />
      <rect className={t(estilos.barra, estilos.tintaRelleno, estilos.r1)} x="41" y="26" width="18" height="64" rx="3" />
      <rect className={t(estilos.barra, estilos.acentoRelleno, estilos.r2)} x="70" y="10" width="18" height="80" rx="3" />
    </svg>
  );
}
