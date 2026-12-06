import type { Metadata } from "next";
import { Stack } from "@astryxdesign/core/Stack";
import { Encabezado } from "./_landing/encabezado";
import { NavegacionLateral } from "./_landing/navegacion-lateral";
import { Articulos } from "./_landing/articulos";
import { Cifras, ComoFunciona, Hero, LlamadoFinal, Marquesina, Perfiles, Pie, Problema, QueEs, Seguridad } from "./_landing/secciones";
import estilos from "./_landing/landing.module.css";

export const metadata: Metadata = {
  title: { absolute: "kuadrAI · Tu plata, cuadrada al toque" },
  description:
    "Cobros con link de Payku, conciliación explicable, boletas de honorarios y pagos con mandato para pymes y freelancers en Chile.",
};

/**
 * Landing pública (ruta base). Presenta kuadrAI a quien llega por primera vez y
 * lleva al inicio de sesión. Concepto visual: "la mesa de cuadre" (skill
 * marca-kuadrai), con titulares partidos por la barra aqua.
 */
export default function Landing() {
  return (
    <Stack gap={0} className={estilos.raiz}>
      <Encabezado />
      <NavegacionLateral />
      <Stack as="main" gap={0}>
        <Hero />
        <Perfiles />
        <Cifras />
        <QueEs />
        <Problema />
        <ComoFunciona />
        <Seguridad />
        <Articulos />
        <Marquesina />
        <LlamadoFinal />
      </Stack>
      <Pie />
    </Stack>
  );
}
