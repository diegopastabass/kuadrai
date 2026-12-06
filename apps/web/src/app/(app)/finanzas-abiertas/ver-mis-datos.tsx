"use client";

import { useState, useTransition } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { verMisDatos } from "@/lib/data/finanzas-abiertas/acciones";
import type { ResumenCuentas } from "@/lib/data/finanzas-abiertas/consentimientos";
import { formatearFecha } from "@/lib/data/finanzas-abiertas/vigencia";
import { ResumenCuentasDemo, type FilaMovimiento, type FilaSaldo } from "./resumen-cuentas";

const TIPO_CUENTA = { corriente: "Cuenta corriente", vista: "Cuenta vista", ahorro: "Cuenta de ahorro", rut: "CuentaRUT" } as const;

const MOTIVO_SIN_DATOS = {
  inexistente: "No encontramos un permiso vigente.",
  expirado: "Este permiso ya expiró o ya se usó. Si quieres, autoriza uno nuevo.",
  revocado: "Revocaste este permiso: ya no leemos esos datos.",
  alcance: "Este permiso no incluye datos que podamos mostrar.",
} as const;

/**
 * Lectura explícita de datos bancarios (mock). Nada se lee al cargar ni al
 * recargar: solo cuando la persona aprieta "Ver mis datos", y cada lectura
 * queda auditada. El componente se monta siempre en la misma posición para
 * conservar el resultado aunque la página se refresque (un solo uso consumido).
 */
export function VerMisDatos({ consentId, esUnUso }: { consentId: string | null; esUnUso: boolean }) {
  const [resultado, setResultado] = useState<ResumenCuentas | null>(null);
  const [cargando, iniciar] = useTransition();

  function ver() {
    if (!consentId) return;
    iniciar(async () => {
      setResultado(await verMisDatos(consentId));
    });
  }

  if (!consentId && !resultado) {
    return <Text color="secondary">Cuando autorices un permiso, desde acá puedes ver tus saldos y movimientos.</Text>;
  }

  return (
    <Stack gap={4}>
      {consentId ? (
        <Stack gap={2} hAlign="start">
          <Text>
            Leemos tus datos solo cuando aprietas el botón, y cada lectura queda registrada en tu auditoría.
            {esUnUso ? " Tu permiso es de un solo uso: después de esta lectura queda expirado." : ""}
          </Text>
          <Button label="Ver mis datos" variant="secondary" isLoading={cargando} onClick={ver} />
        </Stack>
      ) : null}
      {resultado ? <Resultado resumen={resultado} /> : null}
    </Stack>
  );
}

function Resultado({ resumen }: { resumen: ResumenCuentas }) {
  if (!resumen.ok) return <Banner role="status" status="warning" title={MOTIVO_SIN_DATOS[resumen.motivo]} />;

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
    <Stack gap={4}>
      <Text color="secondary" role="status">
        Datos sintéticos de {resumen.titular ? `${resumen.titular.nombre} · ` : ""}Banco Demo (mock). Movimientos del{" "}
        {formatearFecha(resumen.desde)} al {formatearFecha(resumen.hasta)}.
      </Text>
      {resumen.consumido ? (
        <Banner
          status="info"
          title="Este permiso era de un solo uso: ya lo usamos y quedó expirado."
          description="Si necesitas volver a ver tus datos, autoriza un permiso nuevo."
        />
      ) : null}
      <ResumenCuentasDemo saldos={saldos} movimientos={movimientos} />
    </Stack>
  );
}
