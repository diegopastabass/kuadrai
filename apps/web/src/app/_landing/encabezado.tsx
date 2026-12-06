import { Button } from "@astryxdesign/core/Button";
import { Link } from "@astryxdesign/core/Link";
import { Stack } from "@astryxdesign/core/Stack";
import { ANCHO_LANDING } from "./piezas";

const ENLACES = [
  { href: "#como-funciona", texto: "Cómo funciona" },
  { href: "#que-puedes-hacer", texto: "Qué puedes hacer" },
  { href: "#seguridad", texto: "Seguridad" },
] as const;

/** Barra superior fija: logo estático (concepto 1), anclas y acceso. */
export function Encabezado() {
  return (
    <Stack as="header" hAlign="center" paddingInline={6} paddingBlock={3} className="sticky top-0 z-10 border-b border-border bg-body">
      <Stack direction="horizontal" gap={6} vAlign="center" hAlign="between" width="100%" maxWidth={ANCHO_LANDING}>
        <Link href="/" aria-label="kuadrAI, inicio">
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet="/brand/kuadrai-logo-concept1-horizontal-reversed.svg" />
            <img src="/brand/kuadrai-logo-concept1-horizontal-full-color.svg" alt="kuadrAI" width={126} height={39} />
          </picture>
        </Link>
        <Stack as="nav" aria-label="Secciones" direction="horizontal" gap={6} vAlign="center" className="hidden md:flex">
          {ENLACES.map((e) => (
            <Link key={e.href} href={e.href} color="primary">
              {e.texto}
            </Link>
          ))}
        </Stack>
        <Stack direction="horizontal" gap={2} vAlign="center">
          <Button label="Ingresar" variant="ghost" href="/login" />
          <Button label="Crear cuenta" variant="primary" href="/login" />
        </Stack>
      </Stack>
    </Stack>
  );
}
