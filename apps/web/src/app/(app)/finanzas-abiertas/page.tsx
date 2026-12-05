import type { Metadata } from "next";
import { Suspense } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { requerirSesion } from "@/lib/auth/session";
import { listarConsentimientos, obtenerResumenCuentas, type ConsentimientoPanel, type ResumenCuentas } from "@/lib/data/finanzas-abiertas/consentimientos";
import { etiquetaAlcance, formatearFecha, hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { FormularioConsentimiento } from "./formulario-consentimiento";
import { PanelConsentimientos, type FilaConsentimiento } from "./panel-consentimientos";
import { ResumenCuentasDemo, type FilaMovimiento, type FilaSaldo } from "./resumen-cuentas";

export const metadata: Metadata = { title: "Finanzas abiertas" };

const RUTA = "/finanzas-abiertas";

const TIPO_CUENTA = { corriente: "Cuenta corriente", vista: "Cuenta vista", ahorro: "Cuenta de ahorro", rut: "CuentaRUT" } as const;

const MOTIVO_SIN_DATOS = {
  inexistente: "No encontramos un consentimiento vigente.",
  expirado: "Tu consentimiento expiró. Si quieres, autoriza uno nuevo.",
  revocado: "Revocaste este consentimiento: ya no leemos esos datos.",
  alcance: "Este consentimiento no incluye saldos ni movimientos.",
} as const;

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
  const consentimientos = await listarConsentimientos(uid);
  const vigente = consentimientos.find((c) => c.estadoVisible === "autorizado");
  // Se lee antes de armar el panel: un consentimiento de un solo uso queda expirado con esta lectura.
  const resumen = vigente ? await obtenerResumenCuentas(uid, vigente.id) : null;
  const filas = consentimientos.map((c) =>
    filaPanel(resumen?.ok && resumen.consumido && c.id === vigente?.id ? { ...c, estado: "expirado", estadoVisible: "expirado" } : c),
  );

  return (
    <Stack gap={6}>
      {resumen ? <ResumenVigente resumen={resumen} /> : null}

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
          <PanelConsentimientos filas={filas} />
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={2}>
          <Heading level={2}>¿Prefieres no conectar tu banco?</Heading>
          <Text>
            No pasa nada: kuadrAI funciona igual. Puedes subir tu cartola (CSV, Excel o PDF) cuando quieras y la
            cuadramos con tus cobros y boletas.
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}

function ResumenVigente({ resumen }: { resumen: ResumenCuentas }) {
  if (!resumen.ok) {
    return <Banner status="warning" title={MOTIVO_SIN_DATOS[resumen.motivo]} />;
  }
  const saldos: FilaSaldo[] | null =
    resumen.saldos?.map((s) => ({
      cuentaId: s.cuentaId,
      cuenta: s.cuentaEnmascarada,
      tipo: TIPO_CUENTA[s.tipo],
      disponible: formatearClp(clp(s.disponible)),
      contable: formatearClp(clp(s.contable)),
    })) ?? null;
  const cuentas = new Map(resumen.saldos?.map((s) => [s.cuentaId, s.cuentaEnmascarada]) ?? []);
  const movimientos: FilaMovimiento[] | null =
    resumen.movimientos?.slice(0, 10).map((m, i) => ({
      id: `${m.cuentaId}-${m.fecha}-${i}`,
      fecha: formatearFecha(m.fecha),
      glosa: m.glosaEnmascarada,
      cuenta: cuentas.get(m.cuentaId) ?? "—",
      monto: formatearClp(clp(m.monto)),
      esAbono: m.monto >= 0,
    })) ?? null;

  return (
    <Card padding={6}>
      <Stack gap={4}>
        <Stack gap={1}>
          <Heading level={2}>Tus cuentas (demostración)</Heading>
          <Text color="secondary">
            Datos sintéticos de {resumen.titular ? `${resumen.titular.nombre} · ` : ""}Banco Demo (mock). Movimientos del{" "}
            {formatearFecha(resumen.desde)} al {formatearFecha(resumen.hasta)}.
          </Text>
        </Stack>
        {resumen.consumido ? (
          <Banner
            status="info"
            title="Este permiso era de un solo uso: ya lo usamos y quedó expirado."
            description="Si necesitas volver a ver tus datos, autoriza un permiso nuevo."
          />
        ) : null}
        <ResumenCuentasDemo saldos={saldos} movimientos={movimientos} />
      </Stack>
    </Card>
  );
}
