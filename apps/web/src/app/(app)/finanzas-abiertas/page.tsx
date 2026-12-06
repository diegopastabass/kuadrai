import type { Metadata } from "next";
import { Suspense } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { listarConsentimientos, type ConsentimientoPanel } from "@/lib/data/finanzas-abiertas/consentimientos";
import { esUnUso, etiquetaAlcance, formatearFecha, hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { FormularioConsentimiento } from "./formulario-consentimiento";
import { PanelConsentimientos, type FilaConsentimiento } from "./panel-consentimientos";
import { VerMisDatos } from "./ver-mis-datos";

export const metadata: Metadata = { title: "Finanzas abiertas" };

const RUTA = "/finanzas-abiertas";

export default function FinanzasAbiertasPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Heading level={1}>Finanzas abiertas</Heading>
          <Text color="secondary">Tú decides qué datos de tu banco ve kuadrAI, para qué y por cuánto tiempo.</Text>
        </Stack>
        <Banner
          status="info"
          title="Listo para el Sistema de Finanzas Abiertas (rige desde julio de 2027)."
          description="Hoy usamos datos de demostración; la CMF debe habilitar un sandbox. Nunca te pediremos tu clave bancaria."
        />
        <Suspense fallback={<Text color="secondary">Cargando tus consentimientos…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

function filaPanel(c: ConsentimientoPanel): FilaConsentimiento {
  const fecha = (instante: number) => formatearFecha(hoySantiago(new Date(instante)));
  return {
    id: c.id,
    institucion: c.institucion,
    finalidad: c.finalidad,
    datos: c.datos.map(etiquetaAlcance).join(" · "),
    fecha: fecha(c.otorgadoEn ?? c.creadoEn),
    plazo: c.estado === "rechazado" ? "Sin acceso" : `Hasta el ${formatearFecha(c.vigenteHasta)}`,
    estado: c.estadoVisible,
    revocadoEl: c.revocadoEn ? fecha(c.revocadoEn) : null,
    otorgadoPor: "Tú (titular)",
    revocable: c.estadoVisible === "autorizado" || c.estadoVisible === "pendiente",
  };
}

async function Contenido() {
  const { uid } = await requerirSesion(RUTA);
  // Solo lista consentimientos: el render nunca lee datos bancarios ni audita accesos.
  const consentimientos = await listarConsentimientos(uid);
  const vigente = consentimientos.find((c) => c.estadoVisible === "autorizado");

  return (
    <Stack gap={6}>
      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Tus cuentas (demostración)</Heading>
          <VerMisDatos consentId={vigente?.id ?? null} esUnUso={vigente ? esUnUso(vigente) : false} />
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Solicitud de acceso a tus datos</Heading>
          <FormularioConsentimiento />
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={4}>
          <Stack gap={1}>
            <Heading level={2}>Tus consentimientos</Heading>
            <Text color="secondary">Todo lo que has autorizado o rechazado. Puedes revocar en un paso.</Text>
          </Stack>
          <PanelConsentimientos filas={consentimientos.map(filaPanel)} />
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={2}>
          <Heading level={2}>¿Prefieres no conectar tu banco?</Heading>
          <Text>
            No pasa nada: no necesitas autorizar nada para seguir usando kuadrAI. Pronto podrás subir tu cartola y la
            cuadraremos con tus cobros y boletas.
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}
