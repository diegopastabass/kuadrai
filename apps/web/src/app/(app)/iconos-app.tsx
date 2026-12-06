/**
 * Íconos de las secciones de la app (trazo de 24 px, color del texto). Uno
 * por sección: se usan en el menú lateral y en los accesos directos de Inicio.
 */
const TRAZOS = {
  inicio: (
    <>
      <path d="M4 11l8-7 8 7v9H4z" />
      <path d="M10 20v-6h4v6" />
    </>
  ),
  cuentas: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18M16 15h2" />
    </>
  ),
  alertas: (
    <>
      <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
      <path d="M12 8v5M12 16v.5" />
    </>
  ),
  cobros: (
    <>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </>
  ),
  ventas: (
    <>
      <path d="M4 5h16v11H9l-5 4z" />
      <path d="M8 10h8" />
    </>
  ),
  fiado: (
    <>
      <path d="M6 3h12v18H6z" />
      <path d="M9 3v18M12 8h4M12 12h4" />
    </>
  ),
  banco: <path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18" />,
  documentos: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M9 12h7M9 16h5" />
    </>
  ),
  honorarios: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5h6v2M3 13h18" />
    </>
  ),
  boleta: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M12 10v6M9 13h6" />
    </>
  ),
  copiloto: (
    <>
      <rect x="5" y="2" width="14" height="20" rx="2" />
      <path d="M8 6h8M8 11h2M14 11h2M8 15h2M14 15h2M8 19h2M14 19h2" />
    </>
  ),
  conciliacion: (
    <>
      <path d="M3 5h4M3 12h4M3 19h4M17 5h4M17 12h4M17 19h4" />
      <path d="M7 5c5 0 5 7 10 7M7 12c5 0 5 7 10 7" />
    </>
  ),
  pagos: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </>
  ),
  finanzas: <path d="M4 8h13l-3-3M20 16H7l3 3" />,
  calendario: (
    <>
      <rect x="4" y="5" width="16" height="16" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  check: <path d="M5 12l5 5L20 7" />,
  aviso: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16v.5" />
    </>
  ),
  arriba: <path d="M6 15l6-6 6 6" />,
  abajo: <path d="M6 9l6 6 6-6" />,
} as const;

export type NombreIcono = keyof typeof TRAZOS;

export function IconoApp({ nombre, tamano = 18, grosor = 1.8 }: { nombre: NombreIcono; tamano?: number; grosor?: number }) {
  return (
    <svg
      width={tamano}
      height={tamano}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={grosor}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {TRAZOS[nombre]}
    </svg>
  );
}
