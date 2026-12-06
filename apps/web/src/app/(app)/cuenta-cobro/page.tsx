import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { reautenticacionReciente, requerirSesion } from "@/lib/auth/session";
import { MENSAJES_CUENTA_COBRO, RUTA_CUENTA_COBRO, type VistaCuentaCobro } from "@/lib/data/cuenta-cobro/esquemas";
import { vistaCuentaCobro } from "@/lib/data/cuenta-cobro/servidor";
import { BotonRevocarCuenta } from "./boton-revocar-cuenta";
import { AvisoReautenticar, FormularioCuenta } from "./formulario-cuenta";

export const metadata: Metadata = { title: "Cuenta para recibir pagos" };

const FECHA_LARGA = new Intl.DateTimeFormat("es-CL", { dateStyle: "long", timeZone: "America/Santiago" });

export default function CuentaCobroPage() {
  return (
    <Stack as="main" gap={8} padding={8} hAlign="center">
      <Stack gap={8} width="100%" maxWidth={960}>
        <Stack gap={2}>
          <Stack direction="horizontal" gap={3} wrap="wrap" vAlign="center">
            <Heading level={1}>Cuenta para recibir pagos</Heading>
            <Token label="Ambiente de prueba" color="yellow" size="sm" icon={<Icon icon="warning" />} />
          </Stack>
          <Text color="secondary">
            Aquí te llegan los pagos de tus clientes cuando te pagan con su wallet de Payku. Por ahora funciona solo en el
            ambiente de prueba de Payku: no se mueve plata real.
          </Text>
        </Stack>
        <Suspense fallback={<Text color="secondary">Cargando tu cuenta…</Text>}>
          <Contenido />
        </Suspense>
      </Stack>
    </Stack>
  );
}

/** Sección de ajustes: título y explicación a un lado, contenido al otro (plantilla `settings` de Astryx). */
function Seccion({ titulo, descripcion, children }: { titulo: string; descripcion: ReactNode; children: ReactNode }) {
  return (
    <Grid columns={{ minWidth: 300, max: 2 }} gap={10}>
      <Stack gap={1}>
        <Heading level={2}>{titulo}</Heading>
        <Text type="supporting">{descripcion}</Text>
      </Stack>
      <Stack gap={4}>{children}</Stack>
    </Grid>
  );
}

async function Contenido() {
  const sesion = await requerirSesion(RUTA_CUENTA_COBRO);
  const cuenta = await vistaCuentaCobro(sesion.uid);
  const reciente = reautenticacionReciente(sesion);

  return (
    <Stack gap={8}>
      <Seccion
        titulo="Tu cuenta actual"
        descripcion="La cuenta donde recibes los pagos. Tiene que estar a tu nombre y puedes darla de baja cuando quieras."
      >
        {cuenta ? (
          <TarjetaCuenta cuenta={cuenta} />
        ) : (
          <Card padding={6}>
            <EmptyState
              title="Aún no registras una cuenta"
              description="Sin una cuenta registrada, tus clientes no pueden pagarte desde kuadrAI con su wallet de Payku."
              headingLevel={3}
              isCompact
            />
          </Card>
        )}
      </Seccion>

      <Divider />

      <Seccion
        titulo={cuenta ? "Cambiar de cuenta" : "Registrar tu cuenta"}
        descripcion={
          cuenta
            ? "Al guardar una cuenta nueva, damos de baja la anterior. Por seguridad, te pedimos haber iniciado sesión hace poco."
            : "Usa una cuenta a tu nombre. Por seguridad, te pedimos haber iniciado sesión hace poco."
        }
      >
        {reciente ? <FormularioCuenta hayCuenta={cuenta !== null} /> : <AvisoReautenticar mensaje={MENSAJES_CUENTA_COBRO.reautenticar} />}
      </Seccion>

      <Divider />

      <Seccion titulo="Cómo cuidamos tus datos" descripcion="Lo que pasa con tu cuenta después de guardarla.">
        <List density="balanced" hasDividers>
          <ListItem
            align="first-line"
            startContent={<Icon icon="eyeSlash" color="accent" />}
            label="La pyme no ve tu cuenta"
            description={<Text type="supporting">Solo ve el banco y los últimos 4 dígitos. Nunca tu RUT ni el número completo.</Text>}
          />
          <ListItem
            align="first-line"
            startContent={<Icon icon="check" color="accent" />}
            label="Se guarda cifrada"
            description={<Text type="supporting">Ciframos el número de cuenta y el RUT antes de guardarlos.</Text>}
          />
          <ListItem
            align="first-line"
            startContent={<Icon icon="success" color="accent" />}
            label="Tiene que estar a tu nombre"
            description={
              <Text type="supporting">El RUT del titular debe ser el de tu perfil. Así nadie puede desviar tus pagos a otra cuenta.</Text>
            }
          />
          <ListItem
            align="first-line"
            startContent={<Icon icon="info" color="accent" />}
            label="Tú decides cuándo darla de baja"
            description={<Text type="supporting">Al darla de baja, no recibes pagos hasta registrar otra.</Text>}
          />
        </List>
      </Seccion>
    </Stack>
  );
}

function TarjetaCuenta({ cuenta }: { cuenta: VistaCuentaCobro }) {
  return (
    <Card padding={6}>
      <Stack gap={4}>
        <Stack gap={1}>
          <Stack direction="horizontal" gap={2} wrap="wrap" vAlign="center">
            <Text type="large" weight="semibold">
              {cuenta.bancoNombre}
            </Text>
            <Token label="Activa" color="green" size="sm" icon={<Icon icon="success" />} />
          </Stack>
          <Text className="k-num" hasTabularNumbers>
            {`${cuenta.tipoEtiqueta} ••• ${cuenta.ultimos4}`}
          </Text>
          <Text type="supporting">{`Registrada el ${FECHA_LARGA.format(new Date(cuenta.registradaEn))}`}</Text>
        </Stack>
        <Divider />
        <BotonRevocarCuenta cuentaId={cuenta.id} descripcion={`${cuenta.bancoNombre} ••• ${cuenta.ultimos4}`} />
      </Stack>
    </Card>
  );
}
