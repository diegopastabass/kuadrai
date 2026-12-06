import type { ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import Image from "next/image";
import { BandaClara, BandaOscura } from "./banda-oscura";
import { CifraAnimada } from "./cifra-animada";
import { EnVista } from "./en-vista";
import { IconoCobro, IconoCopiloto, IconoCuadre } from "./iconos";
import { LogoKuadrai } from "./logo-kuadrai";
import estilos from "./landing.module.css";
import { MesaDeCuadre } from "./mesa-de-cuadre";
import {
  ANCHO_LANDING,
  Enfasis,
  Etiqueta,
  RUTA_INGRESO,
  Seccion,
  Titular,
} from "./piezas";
import { QueVeLaIa } from "./que-ve-la-ia";

const c = (...clases: Array<string | undefined>) =>
  clases.filter(Boolean).join(" ");

// ---------------------------------------------------------------- Hero

export function Hero() {
  return (
    <Seccion id="inicio" etiquetaId="titulo-principal" className="pt-14 md:pt-20">
      <Grid columns={{ minWidth: 360, max: 2 }} gap={10} align="center">
        <Stack gap={6}>
          <Stack className={c(estilos.entra, estilos.entraNota)}>
            <Etiqueta>Para freelancers y pymes en Chile</Etiqueta>
          </Stack>
          <Titular
            nivel={1}
            tamano="hero"
            id="titulo-principal"
            className={c(estilos.entra, estilos.entraTitular)}
          >
            Tu plata, cuadrada <Enfasis>al toque.</Enfasis>
          </Titular>
          <Stack
            className={c(estilos.entra, estilos.entraBajada)}
            maxWidth={560}
          >
            <Text size="lg" color="secondary" textWrap="pretty">
              kuadrAI junta tus boletas, cobros y pagos, y lo cuadra todo con tu
              cartola. Cada cobro nace con una referencia única: cuando llega la
              transferencia, ya sabemos quién pagó y qué pagó.
            </Text>
          </Stack>
          <Stack
            direction="horizontal"
            gap={3}
            wrap="wrap"
            className={c(
              estilos.entra,
              estilos.entraAcciones,
              estilos.presionable,
            )}
          >
            <Button
              label="Crear mi cuenta"
              variant="primary"
              size="lg"
              href={RUTA_INGRESO}
            />
            <Button
              label="Ver cómo funciona"
              variant="secondary"
              size="lg"
              href="#como-funciona"
            />
          </Stack>
          <Stack className={c(estilos.entra, estilos.entraNota)}>
            <Text type="supporting" className="k-num">
              Cobros con Payku · Nunca te pedimos tu clave tributaria ni la del
              banco
            </Text>
          </Stack>
        </Stack>
        <Stack className={c(estilos.entra, estilos.entraMesa)}>
          <MesaDeCuadre />
        </Stack>
      </Grid>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Perfiles

interface Perfil {
  id: string;
  numero: string;
  etiqueta: string;
  titulo: ReactNode;
  texto: string;
  accion: string;
  destino: string;
  items: ReadonlyArray<{ label: string; texto: string }>;
}

const PERFILES: readonly Perfil[] = [
  {
    id: "freelancers",
    numero: "01",
    etiqueta: "Para freelancers",
    titulo: (
      <>
        Registra tus días. Tu cliente los <Enfasis>confirma.</Enfasis>
      </>
    ),
    texto:
      "Con lo confirmado, kuadrAI calcula bruto, retención y líquido con la tasa del año, cruza tu boleta y te deja el cobro listo por el monto exacto.",
    accion: "Empezar como freelancer",
    destino: RUTA_INGRESO,
    items: [
      {
        label: "Bruto y líquido al toque",
        texto: "Con la retención que corresponde al año y quién la paga.",
      },
      {
        label: "Días confirmados por tu cliente",
        texto: "Le mandas un link y confirma lo trabajado, sin crear cuenta.",
      },
      {
        label: "Boleta cruzada con lo confirmado",
        texto: "Antes de cobrar, revisamos que la boleta calce con los días.",
      },
      {
        label: "Bolsa de impuestos y calendario",
        texto: "Cuánto apartar y cuándo vence el F29 o la Operación Renta.",
      },
    ],
  },
  {
    id: "pymes",
    numero: "02",
    etiqueta: "Para pymes y comercios",
    titulo: (
      <>
        Vende por chat, anota el fiado y cobra con un <Enfasis>link.</Enfasis>
      </>
    ),
    texto:
      "Escribe «véndele 3 tortas a la Sra. Ana a $12.000» y sale el link de Payku. Cuando te pagan, el movimiento se cuadra con tu cartola y ves por qué calza.",
    accion: "Crear mi primer cobro",
    destino: RUTA_INGRESO,
    items: [
      {
        label: "Cobros con link de Payku",
        texto: "Un link por cobro, con referencia única y su estado al día.",
      },
      {
        label: "Libreta de fiado",
        texto: "Lo que te deben, con topes por cliente y abonos por link.",
      },
      {
        label: "Conciliación explicable",
        texto: "Cada propuesta trae su porcentaje de confianza y el porqué.",
      },
      {
        label: "Documentos del SII",
        texto:
          "Sube tu Registro de Compras y Ventas y ten tus facturas a la vista.",
      },
    ],
  },
  {
    id: "agentes",
    numero: "03",
    etiqueta: "Agentes con mandato",
    titulo: (
      <>
        Tus agentes preparan pagos, solo dentro de lo que{" "}
        <Enfasis>firmaste.</Enfasis>
      </>
    ),
    texto:
      "A quién, hasta cuánto, para qué y hasta cuándo. Si algo se sale del mandato, el sistema lo bloquea aunque alguien intente convencerlo. Y el pago lo confirmas tú en Payku.",
    accion: "Ver cómo te protegemos",
    destino: "#seguridad",
    items: [
      {
        label: "Mandatos firmados",
        texto:
          "Una firma ligada a tu cuenta: si alguien los altera, dejan de valer.",
      },
      {
        label: "Topes por pago y por día",
        texto: "Hasta $2.000.000 al día hacia una misma persona.",
      },
      {
        label: "Segunda aprobación",
        texto: "Los pagos sobre $300.000 piden que lo confirmes otra vez.",
      },
      {
        label: "Revocas cuando quieras",
        texto: "Al revocar, los pagos preparados quedan bloqueados.",
      },
    ],
  },
];

export function Perfiles() {
  return (
    <Stack
      as="section"
      aria-label="Para quién es"
      hAlign="center"
      paddingInline={6}
    >
      <Stack width="100%" maxWidth={ANCHO_LANDING}>
        {PERFILES.map((p) => (
          <Grid
            key={p.id}
            columns={{ minWidth: 340, max: 2 }}
            gap={10}
            align="start"
            className="border-t border-border py-16 md:py-20"
          >
            <Stack gap={5} id={p.id} className={c("scroll-mt-24", estilos.revelar)}>
              <Text
                className="k-num"
                color="accent"
              >{`${p.numero} — ${p.etiqueta}`}</Text>
              <Titular nivel={2}>{p.titulo}</Titular>
              <Text size="lg" color="secondary" textWrap="pretty">
                {p.texto}
              </Text>
              <Stack direction="horizontal" className={estilos.presionable}>
                <Button label={p.accion} variant="secondary" href={p.destino} />
              </Stack>
            </Stack>
            <Stack className={estilos.revelar2}>
            <List
              hasDividers
              density="spacious"
              edge="flush"
              aria-label={p.etiqueta}
            >
              {p.items.map((it) => (
                <ListItem
                  key={it.label}
                  align="first-line"
                  startContent={<Icon icon="check" color="accent" />}
                  label={<Text weight="medium">{it.label}</Text>}
                  description={<Text type="supporting">{it.texto}</Text>}
                />
              ))}
            </List>
            </Stack>
          </Grid>
        ))}
      </Stack>
    </Stack>
  );
}

// ---------------------------------------------------------------- Cifras del producto (franja oscura)

/** `cuenta`: la cifra se cuenta desde cero al aparecer (porcentajes y montos). */
const CIFRAS: ReadonlyArray<{
  cifra: string;
  texto: string;
  cuenta?: { valor: number; formato: "porcentaje" | "pesos" };
}> = [
  { cifra: "15,25 %", texto: "de retención de honorarios en 2026 (Ley 21.133), calculada sola", cuenta: { valor: 15.25, formato: "porcentaje" } },
  { cifra: "1 clic", texto: "para que tu cliente confirme los días, sin crear cuenta" },
  { cifra: "$300.000", texto: "sobre este monto, cada pago pide una segunda aprobación", cuenta: { valor: 300000, formato: "pesos" } },
  { cifra: "$2.000.000", texto: "tope diario de pagos hacia una misma persona", cuenta: { valor: 2000000, formato: "pesos" } },
  { cifra: "AES-256", texto: "cifrado por campo para RUT, cuentas y contactos" },
  { cifra: "0", texto: "claves del banco o del SII que te pedimos" },
];

/** Revelado en ola: cada columna de una fila entra un poco después. */
const OLA = [estilos.revelar, estilos.revelar2, estilos.revelar3];

export function Cifras() {
  return (
    <Stack
      as="section"
      aria-label="kuadrAI en cifras"
      className={estilos.marcoBanda}
    >
      <BandaOscura>
        <Stack
          hAlign="center"
          paddingInline={6}
          className={c(estilos.banda, "py-20")}
        >
          <Grid
            columns={{ minWidth: 300, max: 3 }}
            gap={10}
            maxWidth={ANCHO_LANDING}
            width="100%"
          >
            {CIFRAS.map((x, i) => (
              <Stack key={x.cifra} gap={3} className={OLA[i % 3]}>
                {x.cuenta ? (
                  <CifraAnimada valor={x.cuenta.valor} formato={x.cuenta.formato} />
                ) : (
                  <Text className={estilos.cifra}>{x.cifra}</Text>
                )}
                <Text color="secondary">{x.texto}</Text>
              </Stack>
            ))}
          </Grid>
        </Stack>
      </BandaOscura>
    </Stack>
  );
}

// ---------------------------------------------------------------- Qué es + soluciones

const SOLUCIONES = [
  {
    icono: <IconoCuadre />,
    titulo: "Modo cuadre",
    texto:
      "Cartola a un lado y documentos al otro. Cada match es una línea con su confianza; al confirmarlo, queda cosido.",
  },
  {
    icono: <IconoCobro />,
    titulo: "Cobros y fiado",
    texto:
      "Links de Payku con referencia, ventas por chat y la libreta de fiado, con lo que te deben siempre al día.",
  },
  {
    icono: <IconoCopiloto />,
    titulo: "Copiloto tributario",
    texto:
      "Bruto ↔ líquido, quién te retiene, tu bolsa de impuestos y cuándo declarar, con la fórmula a la vista.",
  },
] as const;

export function QueEs() {
  return (
    <Seccion id="que-es" etiquetaId="titulo-que-es">
      <Stack gap={5} hAlign="center" maxWidth={820} className="mx-auto">
        <Etiqueta>Qué es kuadrAI</Etiqueta>
        <Titular nivel={2} id="titulo-que-es" centrado>
          Un libro contable <Enfasis>vivo,</Enfasis> no otro dashboard.
        </Titular>
        <Text size="lg" color="secondary" justify="center" textWrap="pretty">
          kuadrAI conecta tus documentos del SII, tus cobros y tu cartola en una
          sola mesa de cuadre. Cada movimiento se cruza con lo que esperabas
          recibir, con su porqué a la vista, y todo lo que sale hacia afuera
          espera tu confirmación.
        </Text>
      </Stack>
      <EnVista gap={0}>
        <Grid columns={{ minWidth: 280, max: 3 }} gap={5}>
          {SOLUCIONES.map((s, i) => (
            <Stack key={s.titulo} className={c(estilos.tarjetaSolucion, OLA[i % 3])}>
              <Card padding={8} variant="muted" height="100%">
                <Stack gap={4}>
                  {s.icono}
                  <Heading level={3}>{s.titulo}</Heading>
                  <Text color="secondary">{s.texto}</Text>
                </Stack>
              </Card>
            </Stack>
          ))}
        </Grid>
      </EnVista>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Problema

const DATOS_PROBLEMA = [
  {
    cifra: "+1,2 millones",
    texto: "de mipymes en Chile",
    fuente: "Ministerio de Economía, 2026",
  },
  {
    cifra: "58 %",
    texto: "de las facturas se paga fuera de plazo",
    fuente: "Comportamiento de Pago entre Empresas 2026",
  },
  {
    cifra: "74 %",
    texto: "de las pymes cobra a mano",
    fuente: "Asech y CobranzaOnline",
  },
] as const;

const ANTES_DESPUES = [
  {
    antes:
      "Te piden «pásame tus datos» por WhatsApp y el RUT llega mal tipeado.",
    despues:
      "Mandas un link de pago de Payku con referencia única. Tu cliente paga sin copiar nada.",
  },
  {
    antes: "A fin de mes cruzas la cartola con las facturas, fila por fila.",
    despues:
      "Cada pago se cuadra cuando llega, y ves por qué calza: monto, referencia, RUT y fecha.",
  },
  {
    antes: "Un pantallazo de transferencia basta para dar algo por pagado.",
    despues:
      "Un pago cuenta como pagado solo cuando Payku lo confirma. Lo raro queda retenido hasta que lo revises.",
  },
] as const;

export function Problema() {
  return (
    <Seccion etiquetaId="titulo-problema" className="border-t border-border">
      <Grid columns={{ minWidth: 340, max: 2 }} gap={10} align="end">
        <Stack gap={4}>
          <Etiqueta>El problema</Etiqueta>
          <Titular nivel={2} id="titulo-problema">
            Cobrar empieza con un «pásame tus datos». Y termina en una{" "}
            <Enfasis>planilla.</Enfasis>
          </Titular>
        </Stack>
        <Grid columns={{ minWidth: 150, max: 3 }} gap={6}>
          {DATOS_PROBLEMA.map((d) => (
            <Stack key={d.cifra} gap={1}>
              <Text
                className="k-num text-xl"
                weight="bold"
                hasTabularNumbers
                textWrap="nowrap"
              >
                {d.cifra}
              </Text>
              <Text type="supporting" color="primary">
                {d.texto}
              </Text>
              <Text type="supporting">{d.fuente}</Text>
            </Stack>
          ))}
        </Grid>
      </Grid>
      <Stack gap={0}>
        <Grid
          columns={{ minWidth: 300, max: 2 }}
          gap={6}
          className="hidden pb-3 md:grid"
        >
          <Text type="label" color="secondary">
            Hoy
          </Text>
          <Text type="label" color="accent">
            Con kuadrAI
          </Text>
        </Grid>
        {ANTES_DESPUES.map((f) => (
          <Grid
            key={f.antes}
            columns={{ minWidth: 300, max: 2 }}
            gap={6}
            className={c(
              "border-t border-border py-6",
              estilos.filaComparacion,
              estilos.revelar,
            )}
          >
            <Stack direction="horizontal" gap={3} vAlign="start">
              <Icon icon="close" color="secondary" label="Hoy" />
              <Text color="secondary" className={estilos.tachable}>
                {f.antes}
              </Text>
            </Stack>
            <Stack
              direction="horizontal"
              gap={3}
              vAlign="start"
              className={estilos.resuelto}
            >
              <Icon icon="check" color="accent" label="Con kuadrAI" />
              <Text size="lg" weight="medium">
                {f.despues}
              </Text>
            </Stack>
          </Grid>
        ))}
      </Stack>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Cómo funciona

const PASOS = [
  {
    titulo: "Creas el cobro",
    texto:
      "Con un formulario o escribiendo la venta en el chat, como se la dirías a alguien.",
  },
  {
    titulo: "Nace con su huella",
    texto: "Cada cobro lleva una referencia única y su link de pago de Payku.",
  },
  {
    titulo: "Tu cliente paga",
    texto:
      "Desde el link, con tarjeta o transferencia. Nadie se copia datos bancarios.",
  },
  {
    titulo: "Lo verificamos",
    texto: "Confirmamos el pago con Payku: un aviso o un pantallazo no bastan.",
  },
  {
    titulo: "Queda cuadrado",
    texto:
      "Se cruza con tu cartola y tu documento. Si algo no calza, te preguntamos.",
  },
] as const;

const RETRASO_PASO = [
  estilos.r0,
  estilos.r1,
  estilos.r2,
  estilos.r3,
  estilos.r4,
];

export function ComoFunciona() {
  return (
    <Seccion
      id="como-funciona"
      etiquetaId="titulo-como-funciona"
      className="border-t border-border"
    >
      <Stack gap={4} maxWidth={820}>
        <Etiqueta>Cómo funciona</Etiqueta>
        <Titular nivel={2} id="titulo-como-funciona">
          De la venta al <Enfasis>✓ cuadrado,</Enfasis> en cinco pasos.
        </Titular>
      </Stack>
      <EnVista gap={0}>
        <Grid columns={{ minWidth: 190, max: 5 }} gap={6}>
          {PASOS.map((p, i) => (
            <Stack
              key={p.titulo}
              gap={3}
              paddingBlockStart={4}
              className={c(estilos.paso, RETRASO_PASO[i], OLA[i % 3])}
            >
              <Text className="k-num" color="accent" weight="semibold">
                {String(i + 1).padStart(2, "0")}
              </Text>
              <Heading level={3}>{p.titulo}</Heading>
              <Text color="secondary">{p.texto}</Text>
            </Stack>
          ))}
        </Grid>
      </EnVista>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Seguridad

const PRINCIPIOS = [
  {
    titulo: "No tocamos tu plata",
    texto:
      "kuadrAI no guarda fondos ni paga por ti. Prepara el pago y tú lo confirmas en Payku.",
  },
  {
    titulo: "Cifrado por campo",
    texto: "RUT, cuentas y contactos se guardan cifrados con AES-256-GCM.",
  },
  {
    titulo: "Auditoría encadenada",
    texto:
      "Cada acción queda en un registro encadenado: si alguien lo altera, se nota.",
  },
  {
    titulo: "Nunca te pedimos claves",
    texto:
      "Ni tu clave tributaria ni la del banco. Del SII usamos el archivo que tú subes.",
  },
] as const;

export function Seguridad() {
  return (
    <Seccion
      id="seguridad"
      etiquetaId="titulo-seguridad"
      className="border-t border-border"
    >
      <Grid columns={{ minWidth: 340, max: 2 }} gap={10} align="start">
        <Stack gap={5}>
          <Etiqueta>Seguridad</Etiqueta>
          <Titular nivel={2} id="titulo-seguridad">
            Seguridad que <Enfasis>se ve.</Enfasis>
          </Titular>
          <Text size="lg" color="secondary" textWrap="pretty">
            Antes de que un dato llegue a un modelo de IA, lo seudonimizamos.
            Hazte la pregunta que casi nadie se hace: ¿qué ve la IA cuando le
            hablas de tu plata?
          </Text>
        </Stack>
        <QueVeLaIa />
      </Grid>
      <Grid columns={{ minWidth: 240, max: 4 }} gap={8}>
        {PRINCIPIOS.map((p, i) => (
          <Stack
            key={p.titulo}
            gap={3}
            paddingBlockStart={4}
            className={c("border-t-2 border-border-strong", OLA[i % 3])}
          >
            <Text className="k-num" color="accent">
              {`[ ${String(i + 1).padStart(2, "0")} ]`}
            </Text>
            <Heading level={3}>{p.titulo}</Heading>
            <Text color="secondary">{p.texto}</Text>
          </Stack>
        ))}
      </Grid>
    </Seccion>
  );
}

// ---------------------------------------------------------------- Marquesina

const OFICIOS = [
  "Diseñadoras",
  "Desarrolladores",
  "Profesoras",
  "Técnicos",
  "Contadores",
  "Panaderías",
  "Almacenes",
  "Kinesiólogas",
  "Fotógrafos",
  "Turnos y reemplazos",
] as const;

export function Marquesina() {
  return (
    <Stack
      as="section"
      aria-labelledby="titulo-para-quien"
      gap={8}
      className="border-t border-border py-20"
    >
      <Stack hAlign="center" paddingInline={6}>
        <Stack width="100%" maxWidth={ANCHO_LANDING}>
          <Titular nivel={2} id="titulo-para-quien">
            Hecho para quienes <Enfasis>boletean</Enfasis> y venden.
          </Titular>
        </Stack>
      </Stack>
      {/* La lista se repite para el bucle: decorativa (aria-hidden); la frase de abajo dice lo mismo. */}
      <Stack className={estilos.marquesinaMarco} aria-hidden>
        <Stack direction="horizontal" gap={10} className={estilos.marquesina}>
          {[...OFICIOS, ...OFICIOS].map((o, i) => (
            <Text
              key={`${o}-${i}`}
              className={estilos.titularSeccion}
              color={i % 2 ? "secondary" : "primary"}
              textWrap="nowrap"
            >
              {`${o} ·`}
            </Text>
          ))}
        </Stack>
      </Stack>
      <Stack hAlign="center" paddingInline={6}>
        <Stack width="100%" maxWidth={ANCHO_LANDING}>
          <Text color="secondary">
            Diseñadoras, desarrolladores, profesoras, técnicos, contadores,
            panaderías, almacenes, kinesiólogas, fotógrafos y quienes cubren
            turnos.
          </Text>
        </Stack>
      </Stack>
    </Stack>
  );
}

// ---------------------------------------------------------------- Llamado final y pie

export function LlamadoFinal() {
  return (
    <Seccion id="empezar" etiquetaId="titulo-llamado" className="border-t border-border">
      <Stack gap={6} hAlign="center" maxWidth={820} className="mx-auto">
        {/* Logo animado "sellado": el check sella el cuadro (fin de flujo, skill marca-kuadrai). */}
        <img
          src="/brand/anim/kuadrai-anim-3-sellado.svg"
          alt=""
          width={220}
          height={68}
        />
        <Titular nivel={2} tamano="cierre" id="titulo-llamado" centrado>
          ¿Listo para <Enfasis>cuadrar</Enfasis> tu mes?
        </Titular>
        <Text size="lg" color="secondary" justify="center" textWrap="balance">
          Crea tu cuenta y prueba kuadrAI. Hoy funciona en el ambiente de prueba
          de Payku: no se mueve plata real.
        </Text>
        <Stack
          direction="horizontal"
          gap={3}
          wrap="wrap"
          hAlign="center"
          className={estilos.presionable}
        >
          <Button
            label="Crear mi cuenta"
            variant="primary"
            size="lg"
            href={RUTA_INGRESO}
          />
          <Button
            label="Ya tengo cuenta"
            variant="secondary"
            size="lg"
            href={RUTA_INGRESO}
          />
        </Stack>
      </Stack>
    </Seccion>
  );
}

const COLUMNAS_PIE = [
  {
    titulo: "Producto",
    enlaces: [
      { href: "#freelancers", texto: "Freelancers" },
      { href: "#pymes", texto: "Pymes" },
      { href: "#agentes", texto: "Agentes con mandato" },
      { href: "#seguridad", texto: "Seguridad" },
    ],
  },
  {
    titulo: "Tu cuenta",
    enlaces: [
      { href: RUTA_INGRESO, texto: "Ingresar" },
      { href: RUTA_INGRESO, texto: "Crear cuenta" },
    ],
  },
] as const;

type LogoHackathon = { nombre: string; archivo: string; ancho: number; alto: number };

// Logos recortados de la página de la hackathon (fondo transparente), a su
// tamaño original: así mantienen el equilibrio visual de la fuente.
const SPONSORS_HACKATHON: readonly LogoHackathon[] = [
  { nombre: "Payku", archivo: "payku", ancho: 198, alto: 72 },
  { nombre: "Cámara Chilena de la Construcción", archivo: "cchc", ancho: 170, alto: 56 },
  { nombre: "Patagonica", archivo: "patagonica", ancho: 280, alto: 40 },
  { nombre: "markip", archivo: "markip", ancho: 111, alto: 38 },
  { nombre: "Croma", archivo: "croma", ancho: 217, alto: 36 },
  { nombre: "ElevenLabs", archivo: "elevenlabs", ancho: 217, alto: 36 },
  { nombre: "Firecrawl", archivo: "firecrawl", ancho: 144, alto: 40 },
  { nombre: "Wispr Flow", archivo: "wispr-flow", ancho: 204, alto: 40 },
  { nombre: "buk", archivo: "buk", ancho: 82, alto: 40 },
  { nombre: "Mistral AI", archivo: "mistral-ai", ancho: 137, alto: 32 },
  { nombre: "Skyward", archivo: "skyward", ancho: 200, alto: 40 },
  { nombre: "CENIA", archivo: "cenia", ancho: 114, alto: 40 },
  { nombre: "Smart Plus Robotics", archivo: "smart-plus", ancho: 92, alto: 48 },
  { nombre: "wallbit", archivo: "wallbit", ancho: 150, alto: 40 },
];

const ORGANIZADORES_HACKATHON: readonly LogoHackathon[] = [
  { nombre: "Velum Labs", archivo: "velum-labs", ancho: 192, alto: 64 },
  { nombre: "Universidad del Desarrollo", archivo: "udd", ancho: 214, alto: 39 },
  { nombre: "indies.cl", archivo: "indies", ancho: 166, alto: 64 },
  { nombre: "AEmprende", archivo: "aemprende", ancho: 218, alto: 38 },
];

function LogosHackathon({
  titulo,
  logos,
}: {
  titulo: string;
  logos: readonly LogoHackathon[];
}) {
  return (
    <Stack gap={4}>
      <Text className="k-num" type="supporting">
        {titulo}
      </Text>
      <ul className={estilos.logosHackathon} aria-label={titulo}>
        {logos.map((l) => (
          <li key={l.archivo}>
            <Image
              src={`/brand/hackathon/sponsors/${l.archivo}.png`}
              alt={l.nombre}
              width={l.ancho}
              height={l.alto}
              unoptimized
            />
          </li>
        ))}
      </ul>
    </Stack>
  );
}

function BloqueHackathon() {
  return (
    <Stack gap={6}>
      <Stack gap={3}>
        <Text className="k-num" type="supporting">
          Creado en
        </Text>
        <Stack direction="horizontal" gap={3} vAlign="center">
          <span className={estilos.iconoHackathon} aria-hidden="true" />
          <span
            className={estilos.tituloHackathon}
            role="img"
            aria-label="Hack Infra Futuro"
          />
        </Stack>
      </Stack>
      <BandaClara>
        <Stack gap={10} className={estilos.panelSponsors}>
          <LogosHackathon titulo="Sponsors" logos={SPONSORS_HACKATHON} />
          <LogosHackathon titulo="Organizado por" logos={ORGANIZADORES_HACKATHON} />
        </Stack>
      </BandaClara>
    </Stack>
  );
}

export function Pie() {
  return (
    <Stack as="footer" className={estilos.marcoBanda}>
      <BandaOscura>
        <Stack
          hAlign="center"
          paddingInline={6}
          className={c(estilos.banda, "py-16")}
        >
          <Stack gap={10} width="100%" maxWidth={ANCHO_LANDING}>
            <Grid columns={{ minWidth: 200, max: 3 }} gap={10}>
              <Stack gap={2}>
                <LogoKuadrai alto={44} />
                <Text color="secondary">Tu plata, cuadrada al toque.</Text>
              </Stack>
              {COLUMNAS_PIE.map((col) => (
                <Stack
                  key={col.titulo}
                  as="nav"
                  aria-label={col.titulo}
                  gap={3}
                >
                  <Text className="k-num" type="supporting">
                    {col.titulo}
                  </Text>
                  {col.enlaces.map((e) => (
                    <Link key={e.texto} href={e.href} color="primary">
                      {e.texto}
                    </Link>
                  ))}
                </Stack>
              ))}
            </Grid>
            <Divider />
            <BloqueHackathon />
            <Divider />
            <Stack direction="horizontal" gap={6} wrap="wrap" hAlign="between">
              <Text type="supporting" className="k-num">
                Ley 19.628 · Diseñado para la Ley 21.719 · Datos de ejemplo 100
                % sintéticos
              </Text>
              <Text type="supporting">
                Cifras: Ministerio de Economía (2026); Comportamiento de Pago
                entre Empresas en Chile 2026; Asech y CobranzaOnline.
              </Text>
            </Stack>
          </Stack>
        </Stack>
      </BandaOscura>
    </Stack>
  );
}
