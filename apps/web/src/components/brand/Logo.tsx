/**
 * Logo de kuadrAI desde los SVG de `public/brand/` (skill marca-kuadrai).
 * Alterna claro/oscuro con <picture> según `prefers-color-scheme`, igual que el tema.
 * Nunca escribas el logo como texto: usa este componente.
 */

type VarianteLogo = "horizontal" | "icono" | "sello";

const ARCHIVOS: Record<VarianteLogo, { claro: string; oscuro: string; proporcion: number }> = {
  // Concepto 1 "Cuadre": marca principal (viewBox 374,55 × 116).
  horizontal: {
    claro: "/brand/kuadrai-logo-concept1-horizontal-full-color.svg",
    oscuro: "/brand/kuadrai-logo-concept1-horizontal-reversed.svg",
    proporcion: 374.55 / 116,
  },
  // Concepto 1, solo el símbolo: para tamaños bajo 100 px de ancho.
  icono: {
    claro: "/brand/kuadrai-logo-concept1-icon-full-color.svg",
    oscuro: "/brand/kuadrai-logo-concept1-icon-reversed.svg",
    proporcion: 1,
  },
  // Concepto 3 "Sello": secundario, para estados "cuadrado ✓" y la app móvil.
  sello: {
    claro: "/brand/kuadrai-logo-concept3-icon-full-color.svg",
    oscuro: "/brand/kuadrai-logo-concept3-icon-reversed.svg",
    proporcion: 1,
  },
};

export interface LogoProps {
  /** `horizontal` para navbar y portada (ancho mínimo 100 px); `icono` o `sello` bajo ese tamaño. */
  variante?: VarianteLogo;
  /** Ancho en píxeles; el alto se calcula con la proporción del SVG para no deformarlo. */
  ancho: number;
  /** Texto alternativo. Usa `""` solo si el logo es decorativo y el nombre ya está escrito al lado. */
  alt?: string;
}

export function Logo({ variante = "horizontal", ancho, alt = "kuadrAI" }: LogoProps) {
  const archivo = ARCHIVOS[variante];
  const alto = Math.round(ancho / archivo.proporcion);
  return (
    <picture>
      <source srcSet={archivo.oscuro} media="(prefers-color-scheme: dark)" />
      <img src={archivo.claro} alt={alt} width={ancho} height={alto} />
    </picture>
  );
}
