import Link from "next/link";
import { Stack } from "@astryxdesign/core/Stack";

/** Áreas de la app (una por tarea de W2/W3). Agregar aquí cada área nueva (archivo del líder). */
const AREAS = [
  { href: "/dashboard", etiqueta: "Inicio" },
  { href: "/mis-cuentas", etiqueta: "Mis cuentas" },
  { href: "/documentos", etiqueta: "Documentos SII" },
  { href: "/cobros", etiqueta: "Cobros" },
  { href: "/honorarios", etiqueta: "Honorarios" },
  { href: "/boletas/nueva", etiqueta: "Preparar boleta" },
  { href: "/copiloto", etiqueta: "Copiloto tributario" },
  { href: "/conciliacion", etiqueta: "Conciliación" },
  { href: "/pagos", etiqueta: "Pagos por aprobar" },
  { href: "/cuenta-cobro", etiqueta: "Cuenta para recibir pagos" },
  { href: "/ventas", etiqueta: "Ventas" },
  { href: "/fiado", etiqueta: "Fiado" },
  { href: "/alertas", etiqueta: "Alertas" },
  { href: "/finanzas-abiertas", etiqueta: "Finanzas abiertas" },
] as const;

export function NavegacionApp() {
  return (
    <nav aria-label="Secciones de kuadrAI">
      <Stack as="ul" direction="horizontal" gap={4} padding={4} wrap="wrap">
        {AREAS.map((a) => (
          <li key={a.href}>
            <Link href={a.href}>{a.etiqueta}</Link>
          </li>
        ))}
      </Stack>
    </nav>
  );
}
