import { Button } from "@astryxdesign/core/Button";
import { Link } from "@astryxdesign/core/Link";
import { Stack } from "@astryxdesign/core/Stack";
import estilos from "./landing.module.css";
import { LogoKuadrai } from "./logo-kuadrai";
import { ANCHO_LANDING, RUTA_INGRESO } from "./piezas";

const ENLACES = [
  { href: "#freelancers", texto: "Freelancers" },
  { href: "#pymes", texto: "Pymes" },
  { href: "#agentes", texto: "Agentes" },
  { href: "#seguridad", texto: "Seguridad" },
  { href: "#guias", texto: "Guías" },
] as const;

/** Barra superior fija: logo estático (concepto 1), anclas y acceso. */
export function Encabezado() {
  return (
    <Stack as="header" hAlign="center" paddingInline={6} paddingBlock={3} className="sticky top-0 z-10 border-b border-border bg-body">
      <Stack direction="horizontal" gap={4} vAlign="center" hAlign="between" width="100%" maxWidth={ANCHO_LANDING}>
        <Link href="/" aria-label="kuadrAI, inicio">
          <LogoKuadrai alto={34} entrada etiqueta="kuadrAI" />
        </Link>
        <Stack as="nav" aria-label="Secciones" direction="horizontal" gap={6} vAlign="center" className={`hidden md:flex ${estilos.navegacion}`}>
          {ENLACES.map((e) => (
            <Link key={e.href} href={e.href} color="primary">
              {e.texto}
            </Link>
          ))}
        </Stack>
        <Stack direction="horizontal" gap={2} vAlign="center" className={estilos.presionable}>
          {/* En pantallas angostas queda solo "Crear cuenta"; "Ingresar" sigue en el hero y el pie. */}
          <Stack className="hidden sm:flex">
            <Button label="Ingresar" variant="ghost" href={RUTA_INGRESO} />
          </Stack>
          <Button label="Crear cuenta" variant="primary" href={RUTA_INGRESO} />
        </Stack>
      </Stack>
    </Stack>
  );
}
