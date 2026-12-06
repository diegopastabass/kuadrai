import type { Metadata } from "next";
import { Stack } from "@astryxdesign/core/Stack";
import { Encabezado } from "./_landing/encabezado";
import { Cifras, ComoFunciona, Hero, LlamadoFinal, Pie, Problema, QuePuedesHacer, Seguridad } from "./_landing/secciones";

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
    <>
      <Encabezado />
      <Stack as="main" gap={0}>
        <Hero />
        <Cifras />
        <Problema />
        <ComoFunciona />
        <QuePuedesHacer />
        <Seguridad />
        <LlamadoFinal />
      </Stack>
      <Pie />
    </>
  );
}
