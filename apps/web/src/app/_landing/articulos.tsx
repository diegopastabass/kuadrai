"use client";

import { useState } from "react";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import estilos from "./landing.module.css";
import { Enfasis, Etiqueta, Seccion, Titular } from "./piezas";

interface Articulo {
  id: string;
  tema: string;
  titulo: string;
  resumen: string;
  lectura: string;
  /** Párrafos del artículo (texto nuestro; nunca copiado de la fuente). */
  cuerpo: readonly string[];
  /** Datos en filas, cuando el artículo los necesita (p. ej. tasas por año). */
  filas?: ReadonlyArray<{ etiqueta: string; valor: string }>;
  cierre: string;
  fuente: string;
  href: string;
}

/**
 * Artículos de la landing: se leen aquí mismo (panel de lectura) y cada uno
 * termina con su fuente oficial o periodística. Enlaces verificados el
 * 2026-12-05. Las tasas de retención salen de la tabla del repo
 * (packages/shared/src/config/retencion.ts).
 */
const ARTICULOS: readonly Articulo[] = [
  {
    id: "retencion",
    tema: "Boletas",
    titulo: "¿Cuánto te retienen al boletear este año?",
    resumen: "La retención de las boletas de honorarios sube por etapas hasta 2028. Mira la tasa de cada año y cuánto cambia tu líquido.",
    lectura: "3 min",
    cuerpo: [
      "Cuando emites una boleta de honorarios, una parte del monto bruto se retiene. Esa retención no es un cobro extra: sirve para pagar tu impuesto anual y tus cotizaciones de salud y previsión, y se ajusta en la Operación Renta de abril.",
      "Desde la Ley 21.133 la tasa sube un poco cada año, hasta llegar al 17 % en 2028. Así ha ido y así seguirá:",
    ],
    filas: [
      { etiqueta: "2024", valor: "13,75 %" },
      { etiqueta: "2025", valor: "14,5 %" },
      { etiqueta: "2026", valor: "15,25 %" },
      { etiqueta: "2027", valor: "16 %" },
      { etiqueta: "2028 en adelante", valor: "17 %" },
    ],
    cierre:
      "Ejemplo en 2026: por una boleta de $100.000 bruto se retienen $15.250 y recibes $84.750 líquido. En kuadrAI, la calculadora usa siempre la tasa del año de la boleta, así que no tienes que acordarte de cuál toca.",
    fuente: "SII · Aumento gradual de la retención",
    href: "https://www.sii.cl/destacados/boletas_honorarios/aumento_gradual.html",
  },
  {
    id: "mandatario",
    tema: "Impuestos",
    titulo: "Dale acceso a tu contador sin entregarle tu clave",
    resumen: "Con el Mandatario Digital autorizas a otra persona para trámites específicos, por el tiempo que tú decidas, y lo revocas cuando quieras.",
    lectura: "2 min",
    cuerpo: [
      "Pasarle tu clave tributaria a alguien, aunque sea tu contador, es entregarle acceso a todo. El SII tiene una alternativa: el Mandatario Digital. Con él autorizas a otra persona para que haga trámites en tu nombre entrando con su propio RUT y su propia clave.",
      "Tú eliges qué trámites puede hacer (todos los de una institución o solo algunos) y hasta qué fecha. Se configura en sii.cl, en la administración de mandatos: ingresas el nombre y RUT de la persona, los trámites y la fecha de término. Esa persona recibe un correo y debe aceptar.",
    ],
    cierre:
      "Puedes revocar o extender el mandato cuando quieras desde la misma plataforma. kuadrAI sigue la misma idea: nunca te pide tu clave tributaria ni la del banco.",
    fuente: "SII · Mandatario Digital",
    href: "https://www.sii.cl/destacados/renta/2025/mandatario_digital_emprendedores.html",
  },
  {
    id: "pago-30-dias",
    tema: "Cobranza",
    titulo: "Tus facturas se pagan en 30 días: lo dice la ley",
    resumen: "La Ley 21.131 fija 30 días corridos desde que recibes la factura. Un plazo mayor solo vale en casos excepcionales y por escrito.",
    lectura: "2 min",
    cuerpo: [
      "La Ley 21.131, conocida como ley de pago a 30 días, fija que una factura debe pagarse dentro de los 30 días corridos desde que se recibe. Si la factura no indica un plazo, se entiende que es ese.",
      "Las partes pueden pactar un plazo mayor solo en casos excepcionales: tiene que constar por escrito, firmado por ambas, y no puede ser abusivo para quien cobra. Si no se cumplen esos requisitos, rige el plazo de 30 días.",
    ],
    cierre:
      "Saber el plazo es la mitad; la otra es seguir cada cobro. En kuadrAI cada cobro lleva una referencia única y su estado al día, para que sepas qué te deben y desde cuándo.",
    fuente: "LeyChile (BCN) · Ley 21.131",
    href: "https://www.bcn.cl/leychile/navegar?idNorma=1127890",
  },
  {
    id: "comprobantes",
    tema: "Fraude",
    titulo: "Comprobantes falsos: no entregues nada sin ver tu cartola",
    resumen: "La PDI alerta sobre apps que generan comprobantes idénticos a los reales. La regla es simple: confirma el abono en tu banco antes de entregar.",
    lectura: "2 min",
    cuerpo: [
      "La PDI y BancoEstado alertaron sobre una estafa que usa aplicaciones que imitan la app del banco y generan comprobantes de transferencia falsos, idénticos a los reales. Se venden por redes sociales y las víctimas suelen ser comerciantes y vendedores online.",
      "El estafador muestra o manda el pantallazo para que entregues el producto. La recomendación es siempre la misma: no entregues nada hasta ver el abono en tu cartola, en la app oficial de tu banco o en un cajero. Y si te pasó, denuncia en la PDI.",
    ],
    cierre:
      "Por eso en kuadrAI un pago cuenta como pagado solo cuando Payku lo confirma: un pantallazo o un aviso no bastan.",
    fuente: "24 Horas, con información de la PDI",
    href: "https://www.24horas.cl/te-sirve/bancoestado/asi-funciona-la-estafa-con-comprobantes-de-transferencias-falsos-pdi",
  },
  {
    id: "datos-personales",
    tema: "Privacidad",
    titulo: "Qué cambia con la nueva ley de datos personales",
    resumen: "La Ley 21.719 reconoce derechos como acceso, rectificación, oposición y portabilidad, y crea una agencia que fiscaliza su cumplimiento.",
    lectura: "2 min",
    cuerpo: [
      "La Ley 21.719 reforma la ley de datos personales de 1999 (Ley 19.628). Te reconoce derechos de acceso, rectificación, supresión, oposición, portabilidad y bloqueo sobre tus datos, y su ejercicio debe ser gratuito.",
      "También crea la Agencia de Protección de Datos Personales, que fiscaliza, sanciona y promueve buenas prácticas, y pide a las empresas medidas para prevenir infracciones, como modelos de cumplimiento.",
    ],
    cierre:
      "En kuadrAI diseñamos como si ya rigiera por completo: ciframos RUT, cuentas y contactos, guardamos lo mínimo y no dejamos datos personales en los registros.",
    fuente: "LeyChile (BCN) · Ley 21.719",
    href: "https://www.bcn.cl/leychile/navegar?idNorma=1209272",
  },
  {
    id: "finanzas-abiertas",
    tema: "Finanzas abiertas",
    titulo: "Finanzas abiertas: qué son y cuándo llegan",
    resumen: "Compartir tus datos bancarios con apps autorizadas, solo con tu consentimiento. La CMF fijó su entrada en vigor para julio de 2027.",
    lectura: "2 min",
    cuerpo: [
      "El Sistema de Finanzas Abiertas nace de la Ley Fintec y lo regula la CMF. La idea: que puedas compartir tus datos financieros con proveedores autorizados, solo si tú das tu consentimiento, para usar mejores servicios sin entregar tus claves.",
      "En junio de 2026 la CMF publicó la versión final de la norma (NCG 514) con su anexo técnico y postergó su entrada en vigor hasta julio de 2027, con un período piloto y un ambiente de pruebas antes.",
    ],
    cierre:
      "kuadrAI ya modela el consentimiento como lo pide el sistema (qué datos, por cuánto tiempo y revocable), por ahora con datos de prueba.",
    fuente: "CMF · Sistema de Finanzas Abiertas",
    href: "https://www.cmfchile.cl/portal/prensa/625/w4-article-110881.html",
  },
];

/** Revelado en ola: cada columna de la fila entra un poco después. */
const OLA = [estilos.revelar, estilos.revelar2, estilos.revelar3];

const RECURSOS = [
  { texto: "CMF Educa", href: "https://www.cmfchile.cl/educa/" },
  { texto: "SERNAC", href: "https://www.sernac.cl/" },
  { texto: "CSIRT de Gobierno", href: "https://www.csirt.gob.cl/" },
  { texto: "Sercotec", href: "https://www.sercotec.cl/" },
] as const;

export function Articulos() {
  const [abierto, setAbierto] = useState<string | null>(null);
  const articulo = ARTICULOS.find((a) => a.id === abierto) ?? null;

  return (
    <Seccion id="guias" etiquetaId="titulo-guias" className="border-t border-border">
      <Stack direction="horizontal" gap={6} wrap="wrap" hAlign="between" vAlign="end">
        <Stack gap={4} maxWidth={720}>
          <Etiqueta>Artículos</Etiqueta>
          <Titular nivel={2} id="titulo-guias">
            Guías para <Enfasis>cuadrar</Enfasis> tu plata.
          </Titular>
        </Stack>
        <Text type="supporting" className="k-num">
          Escritos por nosotros · con su fuente oficial
        </Text>
      </Stack>

      <Grid columns={{ minWidth: 300, max: 3 }} gap={5}>
        {ARTICULOS.map((a, i) => (
          <Stack
            key={a.id}
            as="button"
            aria-haspopup="dialog"
            onClick={() => setAbierto(a.id)}
            gap={3}
            padding={6}
            className={`${estilos.tarjetaArticulo} ${OLA[i % 3]}`}
          >
            <Stack direction="horizontal" hAlign="between" gap={3}>
              <Text type="supporting" color="accent" className="k-num uppercase tracking-widest">
                {a.tema}
              </Text>
              <Text type="supporting" className="k-num">{`${a.lectura} de lectura`}</Text>
            </Stack>
            <Heading level={3} className={estilos.tituloArticulo}>
              {a.titulo}
            </Heading>
            <Text color="secondary">{a.resumen}</Text>
            <Stack direction="horizontal" gap={2} vAlign="center">
              <Text type="supporting" weight="semibold" color="accent">
                Leer artículo
              </Text>
              <Text type="supporting" color="accent" className={estilos.flecha} aria-hidden>
                →
              </Text>
            </Stack>
          </Stack>
        ))}
      </Grid>

      <Stack direction="horizontal" gap={6} wrap="wrap" vAlign="center">
        <Text type="supporting">Más recursos para tu negocio:</Text>
        {RECURSOS.map((r) => (
          <Link key={r.href} href={r.href} isExternalLink color="primary">
            {r.texto}
          </Link>
        ))}
      </Stack>

      {/* Panel de lectura: el artículo se lee aquí; la fuente queda al final. */}
      <Dialog isOpen={articulo !== null} onOpenChange={(abre) => !abre && setAbierto(null)} width={680} maxHeight="85dvh" purpose="info">
        {articulo ? (
          <>
            <DialogHeader title={articulo.titulo} subtitle={`${articulo.tema} · ${articulo.lectura} de lectura`} onOpenChange={() => setAbierto(null)} />
            <Stack gap={5} padding={6}>
              {articulo.cuerpo.map((p) => (
                <Text key={p} size="lg" textWrap="pretty">
                  {p}
                </Text>
              ))}
              {articulo.filas ? (
                <List hasDividers density="compact" edge="flush" aria-label="Tasas por año">
                  {articulo.filas.map((f) => (
                    <ListItem
                      key={f.etiqueta}
                      label={<Text className="k-num">{f.etiqueta}</Text>}
                      endContent={
                        <Text className="k-num" weight="semibold" hasTabularNumbers>
                          {f.valor}
                        </Text>
                      }
                    />
                  ))}
                </List>
              ) : null}
              <Text size="lg" textWrap="pretty">
                {articulo.cierre}
              </Text>
              <Divider />
              <Stack direction="horizontal" gap={3} wrap="wrap" vAlign="center" hAlign="between">
                <Text type="supporting" className="k-num">{`Fuente: ${articulo.fuente}`}</Text>
                <Link href={articulo.href} isExternalLink color="accent">
                  Leer la fuente oficial
                </Link>
              </Stack>
            </Stack>
          </>
        ) : null}
      </Dialog>
    </Seccion>
  );
}
