import type { Metadata } from "next";
import { Suspense } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { reautenticacionReciente, requerirSesion } from "@/lib/auth/session";
import { MENSAJES_CUENTA_COBRO, RUTA_CUENTA_COBRO, textoCuenta } from "@/lib/data/cuenta-cobro/esquemas";
import { vistaCuentaCobro } from "@/lib/data/cuenta-cobro/servidor";
import { BotonRevocarCuenta } from "./boton-revocar-cuenta";
import { AvisoReautenticar, FormularioCuenta } from "./formulario-cuenta";

export const metadata: Metadata = { title: "Cuenta para recibir pagos" };

export default function CuentaCobroPage() {
  return (
    <Stack as="main" gap={6} padding={8} hAlign="center">
      <Stack gap={6} width="100%" maxWidth={720}>
        <Stack gap={2}>
          <Heading level={1}>Cuenta para recibir pagos</Heading>
          <Text color="secondary">
            Registra la cuenta bancaria donde quieres recibir los pagos de tus clientes. La guardamos cifrada y la pyme
            nunca la ve: solo ve el banco y los últimos 4 dígitos. La cuenta tiene que estar a tu nombre.
          </Text>
          <Text type="supporting" color="secondary">
            Por ahora esto funciona solo en el ambiente de prueba de Payku: no se mueve plata real.
          </Text>
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando tu cuenta…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

async function Contenido() {
  const sesion = await requerirSesion(RUTA_CUENTA_COBRO);
  const cuenta = await vistaCuentaCobro(sesion.uid);
  const reciente = reautenticacionReciente(sesion);

  return (
    <Stack gap={6}>
      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>Tu cuenta actual</Heading>
          {cuenta ? (
            <Stack gap={3}>
              <Stack direction="horizontal" gap={2} wrap="wrap" vAlign="center">
                <Badge variant="neutral" label="Activa" icon={<Icon icon="success" color="success" />} />
                <Text hasTabularNumbers className="k-num">
                  {textoCuenta(cuenta)}
                </Text>
              </Stack>
              <Text type="supporting" color="secondary">
                Si das de baja la cuenta, no recibirás pagos hasta que registres otra.
              </Text>
              <BotonRevocarCuenta cuentaId={cuenta.id} />
            </Stack>
          ) : (
            <EmptyState
              title="Aún no registras una cuenta"
              description="Sin una cuenta registrada, tus clientes no pueden pagarte desde kuadrAI con su wallet de Payku."
              headingLevel={3}
              isCompact
            />
          )}
        </Stack>
      </Card>

      <Card padding={6}>
        <Stack gap={4}>
          <Heading level={2}>{cuenta ? "Cambiar de cuenta" : "Registrar tu cuenta"}</Heading>
          {cuenta ? (
            <Text color="secondary">Al guardar una cuenta nueva, damos de baja la anterior.</Text>
          ) : null}
          {reciente ? <FormularioCuenta hayCuenta={cuenta !== null} /> : <AvisoReautenticar mensaje={MENSAJES_CUENTA_COBRO.reautenticar} />}
        </Stack>
      </Card>
    </Stack>
  );
}
