import type { Metadata } from "next";
import { Suspense } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Divider } from "@astryxdesign/core/Divider";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Stack, StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { requerirSesion } from "@/lib/auth/session";
import { formatearFecha } from "@/lib/data/documentos/vencimientos";
import { obtenerPerfil, obtenerResumenInicio, RUTA_INICIO } from "@/lib/data/inicio/consultas";
import type { Seccion, TipoTarea } from "@/lib/data/inicio/resumen";
import { IconoApp, type NombreIcono } from "../iconos-app";

export const metadata: Metadata = { title: "Inicio" };

const $ = (monto: number) => formatearClp(clp(monto));

const COLOR_TAREA: Record<TipoTarea, "red" | "purple" | "green" | "gray"> = { urgente: "red", fisco: "purple", cobro: "green", suave: "gray" };

const NOMBRE_ROL = { freelancer: "Freelancer", pyme: "Pyme", contador: "Contador" } as const;

const ACCESOS: ReadonlyArray<{ seccion: Seccion; href: string; icono: NombreIcono; titulo: string; descripcion: string }> = [
  { seccion: "cobros", href: "/cobros", icono: "cobros", titulo: "Cobros", descripcion: "Crea un link de cobro, mándaselo a tu cliente y mira cuándo te pagó." },
  { seccion: "ventas", href: "/ventas", icono: "ventas", titulo: "Ventas por chat", descripcion: "Cuéntanos la venta en una línea y te armamos el link de cobro." },
  { seccion: "fiado", href: "/fiado", icono: "fiado", titulo: "Libreta de fiado", descripcion: "Anota lo que fiaste, registra los abonos y cobra por partes." },
  { seccion: "cuentaCobro", href: "/cuenta-cobro", icono: "banco", titulo: "Cuenta para recibir pagos", descripcion: "Donde te llegan los pagos de tus clientes. A tu nombre y cifrada." },
  { seccion: "documentos", href: "/documentos", icono: "documentos", titulo: "Documentos SII", descripcion: "Tus facturas, boletas y deudas tributarias en un solo lugar." },
  { seccion: "honorarios", href: "/honorarios", icono: "honorarios", titulo: "Honorarios", descripcion: "Registra tus servicios y pide a tu cliente que confirme los días u horas." },
  { seccion: "boleta", href: "/boletas/nueva", icono: "boleta", titulo: "Preparar boleta", descripcion: "Deja lista la información para emitir sin errores en sii.cl." },
  { seccion: "copiloto", href: "/copiloto", icono: "copiloto", titulo: "Copiloto tributario", descripcion: "Por cuánto boletear, quién te retiene y cuánto apartar, con su fuente." },
  { seccion: "conciliacion", href: "/conciliacion", icono: "conciliacion", titulo: "Conciliación", descripcion: "Cruzamos tu cartola con tus cobros y te explicamos cada coincidencia." },
  { seccion: "pagos", href: "/pagos", icono: "pagos", titulo: "Pagos por aprobar", descripcion: "Revisa los cobros de tus prestadores antes de pagar: días, boleta, riesgo y mandato." },
  { seccion: "alertas", href: "/alertas", icono: "alertas", titulo: "Alertas", descripcion: "Te avisamos si una compra se sale mucho de lo que sueles gastar." },
  { seccion: "finanzas", href: "/finanzas-abiertas", icono: "finanzas", titulo: "Finanzas abiertas", descripcion: "Tú decides qué datos de tu banco ve kuadrAI, para qué y por cuánto tiempo." },
];

/** "2026-12-06" → "Domingo 6 de diciembre". */
function fechaLarga(hoy: string): string {
  const [y, m, d] = hoy.split("-").map(Number) as [number, number, number];
  const texto = new Intl.DateTimeFormat("es-CL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d))).replace(",", "");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

export default function DashboardPage() {
  return (
    <Stack as="main" padding={8} hAlign="center" minHeight="100dvh">
      <Suspense fallback={<Text color="secondary">Cuadrando tus cifras…</Text>}>
        <Inicio />
      </Suspense>
    </Stack>
  );
}

function Cifra({ children }: { children: string }) {
  return (
    <Text type="code" size="3xl" weight="bold" hasTabularNumbers>
      {children}
    </Text>
  );
}

function Indicador(props: { href: string; titulo: string; icono: NombreIcono; cifra: string; ir: string; children: React.ReactNode }) {
  return (
    <ClickableCard label={`${props.titulo}: ${props.cifra}. ${props.ir}`} href={props.href} padding={5}>
      <Stack gap={2} height="100%">
        <Stack direction="horizontal" hAlign="between" vAlign="center">
          <Text type="label">{props.titulo}</Text>
          <Text color="accent">
            <IconoApp nombre={props.icono} tamano={20} />
          </Text>
        </Stack>
        <Cifra>{props.cifra}</Cifra>
        {props.children}
        <Text color="accent" weight="semibold" size="sm">
          {props.ir} →
        </Text>
      </Stack>
    </ClickableCard>
  );
}

const Meta = ({ children }: { children: React.ReactNode }) => (
  <Text type="supporting" color="secondary">
    {children}
  </Text>
);

async function Inicio() {
  // Frontera DAL: cada lectura vuelve a verificar la sesión y el dueño.
  const sesion = await requerirSesion(RUTA_INICIO);
  const [perfil, r] = await Promise.all([obtenerPerfil(), obtenerResumenInicio(sesion.uid)]);
  const rol = perfil.roles.map((x) => NOMBRE_ROL[x]).join(" · ");
  const fisco = r.fisco === "sin_dato" ? undefined : r.fisco;
  const sinDato = "—";

  return (
    <Stack gap={10} width="100%" maxWidth={1160}>
      <Stack direction="horizontal" hAlign="between" vAlign="end" gap={4} wrap="wrap">
        <Stack gap={2}>
          <Text type="code" size="sm" color="secondary">
            {fechaLarga(r.hoy)}
            {rol ? ` · ${rol}` : ""}
          </Text>
          <Heading level={1} textWrap="balance">
            {perfil.nombre ? `Hola, ${perfil.nombre}.` : "Hola."} {r.tareas.length > 0 ? "Esto pide tu atención hoy." : "Todo en orden."}
          </Heading>
          <Text type="large" color="secondary">
            {r.frase}
          </Text>
        </Stack>
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Button label="Nueva venta" variant="secondary" href="/ventas" />
          <Button label="Crear cobro" variant="primary" href="/cobros" />
        </Stack>
      </Stack>

      <Grid columns={{ minWidth: 220, repeat: "fit" }} gap={3}>
        <Indicador href="/cobros" titulo="Por cobrar" icono="cobros" cifra={r.porCobrar ? $(r.porCobrar.monto) : sinDato} ir="Ver cobros">
          <Meta>
            {r.porCobrar
              ? `${r.porCobrar.cantidad} ${r.porCobrar.cantidad === 1 ? "cobro pendiente" : "cobros pendientes"}${r.porCobrar.borradores.cantidad > 0 ? ` · ${r.porCobrar.borradores.cantidad} ${r.porCobrar.borradores.cantidad === 1 ? "borrador" : "borradores"} de ${$(r.porCobrar.borradores.monto)}` : ""}`
              : "No pudimos leer tus cobros"}
          </Meta>
        </Indicador>
        <Indicador href="/conciliacion" titulo="Cobrado y cuadrado" icono="pagos" cifra={r.cuadrado ? $(r.cuadrado.monto) : sinDato} ir="Ver conciliación">
          <Meta>
            {r.cuadrado
              ? `${r.cuadrado.movimientos} ${r.cuadrado.movimientos === 1 ? "movimiento" : "movimientos"} de la cartola · ${r.cuadrado.porRevisar} por revisar`
              : "No pudimos leer tu conciliación"}
          </Meta>
        </Indicador>
        <Indicador href="/fiado" titulo="Fiado por cobrar" icono="fiado" cifra={r.fiado ? $(r.fiado.monto) : sinDato} ir="Ir al fiado">
          {r.fiado?.principal?.tope ? (
            <ProgressBar
              label={`${r.fiado.principal.nombre} usa ${$(r.fiado.principal.saldo)} de un tope de ${$(r.fiado.principal.tope)}`}
              isLabelHidden
              value={Math.min(r.fiado.principal.saldo, r.fiado.principal.tope)}
              max={r.fiado.principal.tope}
              variant={r.fiado.principal.saldo >= r.fiado.principal.tope ? "warning" : "accent"}
            />
          ) : null}
          <Meta>
            {!r.fiado
              ? "No pudimos leer tu libreta"
              : !r.fiado.principal
                ? "Nadie te debe"
                : `${r.fiado.principal.nombre}${r.fiado.principal.tope ? ` · tope ${$(r.fiado.principal.tope)}` : ""}${r.fiado.clientes > 1 ? ` · y ${r.fiado.clientes - 1} más` : ""}`}
          </Meta>
        </Indicador>
        <Indicador href="/documentos" titulo="Próximo al fisco" icono="calendario" cifra={fisco ? $(fisco.monto) : fisco === null ? $(0) : sinDato} ir="Ver vencimientos">
          <Meta>
            {r.fisco === "sin_dato"
              ? "No pudimos leer tus obligaciones"
              : r.fisco === null
                ? "Sin vencimientos pendientes"
                : `${r.fisco.descripcion} · ${r.fisco.dias < 0 ? "venció" : "vence"} el ${formatearFecha(r.fisco.vencimiento)}`}
          </Meta>
        </Indicador>
      </Grid>

      <Grid columns={{ minWidth: 300, max: 2 }} gap={5} align="start">
        <Card padding={0}>
          <Stack>
            <Stack direction="horizontal" hAlign="between" vAlign="end" gap={3} padding={5}>
              <Heading level={2}>Para hoy</Heading>
              <Text type="code" size="sm" color="secondary">
                {r.tareas.length === 0 ? "Nada pendiente" : `${r.tareas.length} ${r.tareas.length === 1 ? "pendiente" : "pendientes"} · por urgencia`}
              </Text>
            </Stack>
            {r.tareas.length === 0 ? (
              <Stack padding={5}>
                <Text color="secondary">No hay nada que pida tu atención. Buen momento para registrar una venta o revisar tu copiloto.</Text>
              </Stack>
            ) : (
              <Stack as="ol">
                {r.tareas.map((t, i) => (
                  <Stack as="li" key={t.id}>
                    {i > 0 ? <Divider /> : null}
                    <Stack direction="horizontal" hAlign="between" vAlign="center" gap={4} wrap="wrap" padding={5}>
                      <StackItem size="fill">
                        <Stack gap={1}>
                          <Stack hAlign="start">
                            <Token label={t.etiqueta} size="sm" color={COLOR_TAREA[t.tipo]} />
                          </Stack>
                          <Text weight="bold" size="lg">
                            {t.titulo}
                          </Text>
                          <Meta>{t.detalle}</Meta>
                        </Stack>
                      </StackItem>
                      <Button label={t.accion.texto} variant={t.accion.principal ? "primary" : "secondary"} href={t.accion.href} />
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </Card>

        <Card padding={5}>
          <Stack gap={3}>
            <Heading level={2}>Lo último cuadrado</Heading>
            {r.ultimos.length === 0 ? (
              <Meta>{r.cuadrado ? "Todavía no cuadras movimientos de tu cartola." : "No pudimos leer tu conciliación."}</Meta>
            ) : (
              r.ultimos.map((u, i) => (
                <Stack key={`${u.fecha}-${i}`} gap={3}>
                  {i > 0 ? <Divider /> : null}
                  <Stack direction="horizontal" gap={3} vAlign="start">
                    <Text color="accent">
                      <IconoApp nombre="check" tamano={22} grosor={2.2} />
                    </Text>
                    <Stack gap={1}>
                      <Text weight="bold">Abono de {$(u.monto)}</Text>
                      <Meta>
                        {u.fecha ? `${formatearFecha(u.fecha)} · ` : ""}
                        {u.detalle} · confianza {u.confianza} %
                      </Meta>
                    </Stack>
                  </Stack>
                </Stack>
              ))
            )}
            {r.sinAlertasNiPagos ? <Meta>Sin alertas de seguridad ni pagos por aprobar.</Meta> : null}
            <Button label="Abrir conciliación" variant="ghost" href="/conciliacion" />
          </Stack>
        </Card>
      </Grid>

      <Stack as="section" gap={4} aria-labelledby="titulo-accesos">
        <Stack direction="horizontal" hAlign="between" vAlign="end" gap={3} wrap="wrap">
          <Heading level={2} id="titulo-accesos">
            Accesos directos
          </Heading>
          <Meta>Todo lo que puedes hacer en kuadrAI</Meta>
        </Stack>
        <Grid columns={{ minWidth: 240, repeat: "fill" }} gap={3}>
          {ACCESOS.map((a) => {
            const estado = r.accesos[a.seccion];
            return (
              <ClickableCard key={a.href} label={`${a.titulo}. ${estado.texto}`} href={a.href} padding={5}>
                <Stack gap={2} height="100%">
                  <Text color="accent">
                    <IconoApp nombre={a.icono} tamano={24} />
                  </Text>
                  <Heading level={3}>{a.titulo}</Heading>
                  <Text size="sm" color="secondary">
                    {a.descripcion}
                  </Text>
                  <Stack direction="horizontal" gap={1.5} vAlign="center">
                    {estado.ojo ? (
                      <Token label={estado.texto} size="sm" color="red" />
                    ) : (
                      <Text type="code" size="xsm" color="secondary">
                        {estado.texto}
                      </Text>
                    )}
                  </Stack>
                </Stack>
              </ClickableCard>
            );
          })}
        </Grid>
      </Stack>

      {r.porCobrar === null || r.cuadrado === null || r.fiado === null || r.fisco === "sin_dato" ? (
        <Banner status="warning" title="Algunas cifras no se pudieron leer" description="Las marcamos con «—». Vuelve a cargar la página en un rato." />
      ) : null}
    </Stack>
  );
}
