import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { MesaDeCuadre } from "./mesa-de-cuadre";
import { ANCHO_LANDING, Etiqueta, Seccion, Titular } from "./piezas";

const RUTA_INGRESO = "/login";

// ---------------------------------------------------------------- Hero

export function Hero() {
  return (
    <Seccion etiquetaId="titulo-principal" className="pt-16 md:pt-24">
      <Grid columns={{ minWidth: 360, max: 2 }} gap={10} align="center">
        <Stack gap={6}>
          <Etiqueta>Para pymes y freelancers en Chile</Etiqueta>
          <Titular nivel={1} tipo="display-1" id="titulo-principal" antes="Tu plata," despues="cuadrada al toque." />
          <Text size="lg" color="secondary" textWrap="pretty">
            kuadrAI concilia desde el origen: cada cobro nace con una referencia única, así que cuando llega la
            transferencia ya sabemos quién pagó y qué pagó. Cobros, boletas, facturas y cartola en un solo lugar, sin
            planillas.
          </Text>
          <Stack direction="horizontal" gap={3} wrap="wrap">
            <Button label="Crear mi cuenta" variant="primary" size="lg" href={RUTA_INGRESO} />
            <Button label="Ver cómo funciona" variant="secondary" size="lg" href="#como-funciona" />
          </Stack>
          <Text type="supporting" className="k-num">
            Cobros con Payku · Nunca te pedimos tu clave tributaria ni la del banco
          </Text>
        </Stack>
        <MesaDeCuadre />
      </Grid>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Cifras

const CIFRAS = [
  { cifra: "+1,2 millones", texto: "de mipymes en Chile: el 98,5 % de las empresas.", fuente: "Ministerio de Economía, 2026" },
  { cifra: "58 %", texto: "de las facturas se paga fuera del plazo legal.", fuente: "Comportamiento de Pago entre Empresas en Chile 2026" },
  { cifra: "74 %", texto: "de las pymes cobra a mano, sin herramientas especializadas.", fuente: "Asech y CobranzaOnline" },
] as const;

export function Cifras() {
  return (
    <Stack as="section" aria-label="El problema en cifras" hAlign="center" paddingInline={6} className="border-y border-border bg-muted">
      <Grid columns={{ minWidth: 260, max: 3 }} gap={0} maxWidth={ANCHO_LANDING} width="100%">
        {CIFRAS.map((c) => (
          <Stack key={c.cifra} gap={2} paddingBlock={8} paddingInline={4}>
            <Text type="display-2" className="k-num" hasTabularNumbers>
              {c.cifra}
            </Text>
            <Text>{c.texto}</Text>
            <Text type="supporting">{`Fuente: ${c.fuente}`}</Text>
          </Stack>
        ))}
      </Grid>
    </Stack>
  );
}

// ---------------------------------------------------------------- Problema

const ANTES_DESPUES = [
  {
    antes: "Te piden «pásame tus datos» por WhatsApp y el RUT llega mal tipeado.",
    despues: "Mandas un link de pago de Payku con referencia única. Tu cliente paga sin copiar nada.",
  },
  {
    antes: "A fin de mes cruzas la cartola con las facturas, fila por fila.",
    despues: "Cada pago se cuadra cuando llega, y ves por qué calza: monto, referencia, RUT y fecha.",
  },
  {
    antes: "Un comprobante de transferencia basta para dar algo por pagado.",
    despues: "Un pago cuenta como pagado solo cuando Payku lo confirma. Lo raro queda retenido hasta que lo revises.",
  },
] as const;

export function Problema() {
  return (
    <Seccion etiquetaId="titulo-problema">
      <Stack gap={4} maxWidth={820}>
        <Etiqueta>El problema</Etiqueta>
        <Titular nivel={2} id="titulo-problema" antes="Cobrar empieza con un «pásame tus datos»." despues="Y termina en una planilla." />
      </Stack>
      <Stack gap={0}>
        <Grid columns={{ minWidth: 300, max: 2 }} gap={6} className="hidden md:grid">
          <Text type="label" color="secondary">
            Hoy
          </Text>
          <Text type="label" color="accent">
            Con kuadrAI
          </Text>
        </Grid>
        {ANTES_DESPUES.map((f) => (
          <Grid key={f.antes} columns={{ minWidth: 300, max: 2 }} gap={6} className="border-t border-border py-6">
            <Stack direction="horizontal" gap={3} vAlign="start">
              <Icon icon="close" color="secondary" label="Hoy" />
              <Text color="secondary">{f.antes}</Text>
            </Stack>
            <Stack direction="horizontal" gap={3} vAlign="start">
              <Icon icon="check" color="accent" label="Con kuadrAI" />
              <Text type="large">{f.despues}</Text>
            </Stack>
          </Grid>
        ))}
      </Stack>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Cómo funciona

const PASOS = [
  { titulo: "Creas el cobro", texto: "Con un formulario o escribiendo la venta en el chat: «véndele 3 tortas a la Sra. Ana a $12.000»." },
  { titulo: "Nace con su huella", texto: "Cada cobro lleva una referencia única y su link de pago de Payku." },
  { titulo: "Tu cliente paga", texto: "Desde el link, con tarjeta o transferencia. Nadie se copia datos bancarios." },
  { titulo: "Lo verificamos", texto: "Confirmamos el pago con Payku: un aviso o un pantallazo no bastan." },
  { titulo: "Queda cuadrado", texto: "Se cruza con tu cartola y tu documento. Si algo no calza, te preguntamos." },
] as const;

export function ComoFunciona() {
  return (
    <Seccion id="como-funciona" etiquetaId="titulo-como-funciona" className="scroll-mt-20">
      <Stack gap={4} maxWidth={820}>
        <Etiqueta>Cómo funciona</Etiqueta>
        <Titular nivel={2} id="titulo-como-funciona" antes="De la venta al ✓ cuadrado." despues="En cinco pasos." />
      </Stack>
      <Grid columns={{ minWidth: 200, max: 5 }} gap={6}>
        {PASOS.map((p, i) => (
          <Stack key={p.titulo} gap={3} paddingBlockStart={4} className="border-t-2 border-border-strong">
            <Text className="k-num" color="accent" weight="semibold">
              {String(i + 1).padStart(2, "0")}
            </Text>
            <Heading level={3}>{p.titulo}</Heading>
            <Text color="secondary">{p.texto}</Text>
          </Stack>
        ))}
      </Grid>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Qué puedes hacer

const GRUPOS = [
  {
    titulo: "Si tienes una pyme o un comercio",
    items: [
      { label: "Cobros con link de Payku", texto: "Un link por cobro, con referencia única y su estado al día." },
      { label: "Conciliación explicable", texto: "Cada propuesta trae su porcentaje de confianza y el porqué. Tú confirmas." },
      { label: "Ventas por chat", texto: "Escribe la venta como se la dirías a alguien y sale el link de cobro." },
      { label: "Libreta de fiado", texto: "Anota lo que te deben, con topes por cliente y abonos por link." },
      { label: "Documentos del SII", texto: "Sube tu Registro de Compras y Ventas y ten tus facturas a la vista." },
    ],
  },
  {
    titulo: "Si boleteas honorarios",
    items: [
      { label: "Bruto y líquido al toque", texto: "Con la retención que corresponde al año y quién la paga." },
      { label: "Días confirmados por tu cliente", texto: "Le mandas un link y confirma lo trabajado, sin correos de ida y vuelta." },
      { label: "Boleta cruzada con lo confirmado", texto: "Antes de cobrar, revisamos que la boleta calce con los días." },
      { label: "Bolsa de impuestos y calendario", texto: "Cuánto apartar y cuándo vence el F29 o la Operación Renta." },
      { label: "Cuenta para recibir pagos", texto: "Guardada cifrada: quien te paga solo ve el banco y los últimos 4 dígitos." },
    ],
  },
] as const;

export function QuePuedesHacer() {
  return (
    <Seccion id="que-puedes-hacer" etiquetaId="titulo-que-puedes-hacer" className="scroll-mt-20">
      <Stack gap={4} maxWidth={820}>
        <Etiqueta>Qué puedes hacer</Etiqueta>
        <Titular nivel={2} id="titulo-que-puedes-hacer" antes="Una mesa de cuadre" despues="para tu forma de trabajar." />
      </Stack>
      <Grid columns={{ minWidth: 320, max: 2 }} gap={10}>
        {GRUPOS.map((g) => (
          <Stack key={g.titulo} gap={4}>
            <Heading level={3}>{g.titulo}</Heading>
            <List hasDividers density="balanced" edge="flush">
              {g.items.map((it) => (
                <ListItem
                  key={it.label}
                  align="first-line"
                  startContent={<Icon icon="check" color="accent" />}
                  label={it.label}
                  description={<Text type="supporting">{it.texto}</Text>}
                />
              ))}
            </List>
          </Stack>
        ))}
      </Grid>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Seguridad

const PRINCIPIOS = [
  {
    titulo: "No tocamos tu plata",
    texto: "kuadrAI no guarda fondos ni paga por ti. Prepara el pago y tú lo confirmas en Payku.",
  },
  {
    titulo: "Agentes con mandato",
    texto: "Solo preparan lo que autorizaste por escrito: a quién, hasta cuánto y hasta cuándo, con topes diarios.",
  },
  {
    titulo: "Nunca te pedimos claves",
    texto: "Ni tu clave tributaria ni la del banco. Del SII usamos el archivo que tú subes.",
  },
  {
    titulo: "Tus datos, cifrados",
    texto: "RUT, cuentas y contactos se guardan cifrados, y cada acción queda registrada.",
  },
] as const;

export function Seguridad() {
  return (
    <Stack as="section" id="seguridad" aria-labelledby="titulo-seguridad" hAlign="center" paddingInline={6} paddingBlock={10} className="scroll-mt-20 bg-muted">
      <Stack gap={10} width="100%" maxWidth={ANCHO_LANDING}>
        <Stack gap={4} maxWidth={820}>
          <Etiqueta>Seguridad</Etiqueta>
          <Titular nivel={2} id="titulo-seguridad" antes="kuadrAI prepara." despues="Tú decides." />
        </Stack>
        <Grid columns={{ minWidth: 240, max: 4 }} gap={8}>
          {PRINCIPIOS.map((p, i) => (
            <Stack key={p.titulo} gap={3} paddingBlockStart={4} className="border-t-2 border-border-strong">
              <Text className="k-num" color="accent">
                {`[ ${String(i + 1).padStart(2, "0")} ]`}
              </Text>
              <Heading level={3}>{p.titulo}</Heading>
              <Text color="secondary">{p.texto}</Text>
            </Stack>
          ))}
        </Grid>
      </Stack>
    </Stack>
  );
}

// ---------------------------------------------------------------- Llamado final y pie

export function LlamadoFinal() {
  return (
    <Seccion etiquetaId="titulo-llamado">
      <Stack gap={6} hAlign="center" paddingBlock={8}>
        {/* Logo animado "sellado": el check sella el cuadro (fin de flujo, skill marca-kuadrai). */}
        <img src="/brand/anim/kuadrai-anim-3-sellado.svg" alt="" width={220} height={68} />
        <Heading level={2} type="display-2" justify="center" textWrap="balance" id="titulo-llamado">
          ¿Cuadramos tu plata?
        </Heading>
        <Text size="lg" color="secondary" justify="center" textWrap="balance">
          Crea tu cuenta y prueba kuadrAI con datos de ejemplo. Hoy funciona en el ambiente de prueba de Payku: no se
          mueve plata real.
        </Text>
        <Stack direction="horizontal" gap={3} wrap="wrap" hAlign="center">
          <Button label="Crear mi cuenta" variant="primary" size="lg" href={RUTA_INGRESO} />
          <Button label="Ya tengo cuenta" variant="secondary" size="lg" href={RUTA_INGRESO} />
        </Stack>
      </Stack>
    </Seccion>
  );
}

export function Pie() {
  return (
    <Stack as="footer" hAlign="center" paddingInline={6} paddingBlock={8} className="border-t border-border">
      <Stack gap={6} width="100%" maxWidth={ANCHO_LANDING}>
        <Stack direction="horizontal" gap={6} hAlign="between" vAlign="center" wrap="wrap">
          <Stack gap={1}>
            <Text weight="semibold">kuadrAI</Text>
            <Text type="supporting">Tu plata, cuadrada al toque.</Text>
          </Stack>
          <Stack as="nav" aria-label="Pie de página" direction="horizontal" gap={6} wrap="wrap">
            <Link href="#como-funciona" color="primary">
              Cómo funciona
            </Link>
            <Link href="#seguridad" color="primary">
              Seguridad
            </Link>
            <Link href={RUTA_INGRESO} color="primary">
              Ingresar
            </Link>
          </Stack>
        </Stack>
        <Divider />
        <Text type="supporting">
          Hecho en Chile para pymes y freelancers. Cifras: Ministerio de Economía (2026); informe Comportamiento de Pago
          entre Empresas en Chile 2026; Asech y CobranzaOnline.
        </Text>
      </Stack>
    </Stack>
  );
}
