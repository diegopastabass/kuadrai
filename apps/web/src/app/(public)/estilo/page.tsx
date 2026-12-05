import type { Metadata } from "next";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { calcularDv, clp, formatearClp } from "@kuadrai/shared";
import { EstadoCobroBadge, type EstadoCobro } from "@/components/brand/EstadoCobroBadge";
import { Logo } from "@/components/brand/Logo";
import { Swatch, type SwatchProps } from "@/components/brand/Swatch";
import { CamposDemo } from "./_componentes/CamposDemo";
import { TablaCobros, type FilaCobro } from "./_componentes/TablaCobros";

export const metadata: Metadata = {
  title: "Estilo",
  description: "Referencia viva del sistema de diseño de kuadrAI: logo, paleta, tipografías y componentes.",
};

const SECCIONES = [
  { id: "logo", titulo: "Logo e ícono" },
  { id: "paleta", titulo: "Paleta y tokens" },
  { id: "tipografia", titulo: "Tipografía" },
  { id: "componentes", titulo: "Componentes" },
  { id: "accesibilidad", titulo: "Accesibilidad" },
] as const;

/* Contrastes medidos con la fórmula de WCAG 2.1 sobre los valores de brand/tokens.css. */
const GRUPOS_COLOR: { id: string; titulo: string; descripcion: string; colores: SwatchProps[] }[] = [
  {
    id: "paleta-fondos",
    titulo: "Fondos y superficies",
    descripcion: "La mesa de cuadre: crema cálido en claro, carbón en oscuro.",
    colores: [
      {
        nombre: "Fondo",
        muestra: "bg-body",
        tokenTema: "--color-background-body",
        tokenMarca: "--k-bg",
        uso: "Fondo de la página y de las superficies principales.",
        contraste: "texto principal 10,2:1 (claro) · 10,8:1 (oscuro), AAA.",
      },
      {
        nombre: "Tarjeta",
        muestra: "bg-card",
        tokenTema: "--color-background-card",
        uso: "Tarjetas, popovers y zonas atenuadas (gris Gruvbox light1 / dark1).",
        contraste: "texto principal 8,5:1 en ambos modos, AAA.",
      },
    ],
  },
  {
    id: "paleta-texto",
    titulo: "Texto",
    descripcion: "El texto de cuerpo va siempre en el color principal, nunca en aqua.",
    colores: [
      {
        nombre: "Texto principal",
        muestra: "bg-primary",
        tokenTema: "--color-text-primary",
        tokenMarca: "--k-fg",
        uso: "Cuerpo, títulos, cifras y el símbolo del logo.",
        contraste: "10,2:1 (claro) · 10,8:1 (oscuro) sobre el fondo, AAA.",
      },
      {
        nombre: "Texto secundario",
        muestra: "bg-secondary",
        tokenTema: "--color-text-secondary",
        uso: "Descripciones, ayudas de campo y encabezados de tabla.",
        contraste: "7,8:1 (claro) · 8,6:1 (oscuro) sobre el fondo; 6,4:1 sobre tarjeta, AA.",
      },
    ],
  },
  {
    id: "paleta-acento",
    titulo: "Acento",
    descripcion: "Un solo acento: el aqua marca lo que cuadra. Sin azules, morados ni degradados.",
    colores: [
      {
        nombre: "Aqua",
        muestra: "bg-accent-bg",
        tokenTema: "--color-accent",
        tokenMarca: "--k-accent",
        uso: "Botón primario, links destacados, foco, íconos y el estado conciliado.",
        contraste:
          "4,4:1 (claro) · 7,0:1 (oscuro) sobre el fondo. En claro solo para íconos, bordes de foco y texto ≥ 18 px o ≥ 14 px en negrita.",
      },
      {
        nombre: "Texto sobre aqua",
        muestra: "bg-on-accent",
        tokenTema: "--color-on-accent",
        uso: "Etiqueta del botón primario.",
        contraste: "4,4:1 (claro) · 7,0:1 (oscuro) contra el aqua.",
      },
    ],
  },
  {
    id: "paleta-estados",
    titulo: "Estados",
    descripcion: "Nunca solo por color: siempre con ícono y etiqueta, como “✓ Cuadrado”, “Pendiente” o “En riesgo”.",
    colores: [
      {
        nombre: "OK · cuadrado",
        muestra: "bg-success",
        tokenTema: "--color-success",
        tokenMarca: "--k-ok",
        uso: "Pagos recibidos y cuentas que cuadran.",
        contraste: "4,3:1 (claro) · 7,1:1 (oscuro) sobre el fondo: válido para íconos (≥ 3:1).",
      },
      {
        nombre: "Pendiente",
        muestra: "bg-warning",
        tokenTema: "--color-warning",
        tokenMarca: "--k-pending",
        uso: "Cobros por pagar y tareas por revisar.",
        contraste: "3,3:1 (claro) · 8,7:1 (oscuro) sobre el fondo: válido para íconos (≥ 3:1).",
      },
      {
        nombre: "En riesgo",
        muestra: "bg-error",
        tokenTema: "--color-error",
        tokenMarca: "--k-risk",
        uso: "Rechazos, alertas de fraude y errores de validación.",
        contraste: "7,6:1 (claro) · 4,3:1 (oscuro) sobre el fondo, AA en íconos y texto grande.",
      },
    ],
  },
  {
    id: "paleta-grises",
    titulo: "Grises y bordes",
    descripcion: "Solo grises de Gruvbox para separar sin competir con el acento.",
    colores: [
      {
        nombre: "Borde",
        muestra: "bg-border",
        tokenTema: "--color-border",
        uso: "Divisores y bordes de tarjetas (decorativos).",
        contraste: "decorativo: no transmite información por sí solo.",
      },
      {
        nombre: "Borde de control",
        muestra: "bg-border-strong",
        tokenTema: "--color-border-control",
        uso: "Bordes de campos y controles; el foco agrega el contorno aqua.",
        contraste: "la etiqueta visible y el foco aqua (≥ 3:1) identifican el control.",
      },
    ],
  },
];

const ESTADOS_DEMO: EstadoCobro[] = ["pagado", "pendiente", "rechazado", "conciliado"];

/* Datos 100 % sintéticos. */
const COBROS: FilaCobro[] = [
  { referencia: "KUA-0041", cliente: "Panadería Los Aromos", asunto: "Diseño de logo", montoClp: formatearClp(clp(450000)), estado: "pagado" },
  { referencia: "KUA-0042", cliente: "Ferretería El Perno", asunto: "Mantención web, noviembre", montoClp: formatearClp(clp(89990)), estado: "pendiente" },
  { referencia: "KUA-0043", cliente: "Café La Esquina", asunto: "Sesión de fotos", montoClp: formatearClp(clp(1250000)), estado: "rechazado" },
  { referencia: "KUA-0044", cliente: "Estudio Contable Sur", asunto: "Asesoría tributaria", montoClp: formatearClp(clp(320500)), estado: "conciliado" },
];

const PAUTAS_A11Y = [
  "Contraste WCAG 2.1 AA: texto de cuerpo en el color principal (sobre 8:1); el aqua solo en botones, íconos y texto grande.",
  "Estados con ícono y etiqueta, nunca solo con color.",
  "Foco visible con contorno aqua: 4,4:1 en claro y 7,0:1 en oscuro, sobre el mínimo de 3:1.",
  "Todo se usa con teclado; los títulos siguen un orden sin saltos y cada sección tiene su nombre.",
  "Las animaciones duran entre 150 y 250 ms y se apagan con “reducir movimiento” del sistema.",
];

const RUT_EJEMPLO = `76.543.210-${calcularDv(76543210)}`;

const ESCALA: { nombre: string; token: string; muestra: React.ReactNode }[] = [
  { nombre: "Display 1", token: "--text-display-1-size", muestra: <Text type="display-1">Cuadrado</Text> },
  { nombre: "Display 2", token: "--text-display-2-size", muestra: <Text type="display-2">Cuadrado</Text> },
  { nombre: "Display 3", token: "--text-display-3-size", muestra: <Text type="display-3">Cuadrado</Text> },
  { nombre: "Título 1", token: "--text-heading-1-size", muestra: <Text size="2xl" weight="bold">Tu plata, cuadrada al toque</Text> },
  { nombre: "Título 2", token: "--text-heading-2-size", muestra: <Text size="xl" weight="bold">Cobros de la semana</Text> },
  { nombre: "Título 3", token: "--text-heading-3-size", muestra: <Text size="lg" weight="bold">Por cobrar hoy</Text> },
  { nombre: "Título 4", token: "--text-heading-4-size", muestra: <Text size="base" weight="bold">Detalle del cobro</Text> },
  { nombre: "Texto grande", token: "type=\"large\"", muestra: <Text type="large">Tienes 3 cobros por revisar.</Text> },
  { nombre: "Cuerpo", token: "type=\"body\"", muestra: <Text>Tu cliente pagó el link de Payku y la boleta calza.</Text> },
  { nombre: "Etiqueta", token: "type=\"label\"", muestra: <Text type="label">Monto en pesos</Text> },
  { nombre: "Apoyo", token: "type=\"supporting\"", muestra: <Text type="supporting">Actualizado hace 5 minutos.</Text> },
];

function Seccion({ id, titulo, children }: { id: string; titulo: string; children: React.ReactNode }) {
  return (
    <Stack as="section" aria-labelledby={id} gap={6}>
      <Heading level={2} id={id}>
        {titulo}
      </Heading>
      {children}
    </Stack>
  );
}

function Subseccion({ id, titulo, descripcion, children }: { id: string; titulo: string; descripcion?: string; children: React.ReactNode }) {
  return (
    <Stack as="section" aria-labelledby={id} gap={3}>
      <Heading level={3} id={id}>
        {titulo}
      </Heading>
      {descripcion ? (
        <Text as="p" color="secondary">
          {descripcion}
        </Text>
      ) : null}
      {children}
    </Stack>
  );
}

export default function EstiloPage() {
  return (
    <Stack as="main" padding={8} hAlign="center">
      <Stack gap={10} maxWidth={1120} width="100%">
        <Stack as="header" gap={4}>
          <Logo ancho={240} />
          <Heading level={1}>Sistema de diseño</Heading>
          <Text as="p" type="large">
            Referencia viva de la marca kuadrAI: logo, paleta Gruvbox · Aqua, tipografías y componentes Astryx. Todo lo que ves
            acá lee los tokens del tema, así que cambia solo entre modo claro y oscuro.
          </Text>
          <Stack as="nav" aria-label="Secciones de la página" gap={2}>
            <Text weight="semibold">En esta página</Text>
            <Stack as="ul" direction="horizontal" gap={4} wrap="wrap">
              {SECCIONES.map((s) => (
                <Stack as="li" key={s.id}>
                  {/* Links en color de texto y subrayados: el aqua claro no da AA en texto chico. */}
                  <Link href={`#${s.id}`} color="primary" hasUnderline>
                    {s.titulo}
                  </Link>
                </Stack>
              ))}
            </Stack>
          </Stack>
        </Stack>

        <Divider />

        <Seccion id="logo" titulo="Logo e ícono">
          <Text as="p">
            Marca principal: concepto 1 “Cuadre”, los corchetes debe y haber unidos por la línea de match aqua. Siempre desde el
            SVG, con margen libre de media altura del símbolo y nunca bajo 100 px de ancho en horizontal.
          </Text>
          <Grid columns={{ minWidth: 240 }} gap={4}>
            <Card padding={6}>
              <Stack gap={3} hAlign="start">
                <Logo ancho={240} />
                <Text weight="semibold">Horizontal</Text>
                <Text color="secondary">Navbar, portada y documentos.</Text>
              </Stack>
            </Card>
            <Card padding={6}>
              <Stack gap={3} hAlign="start">
                <Logo variante="icono" ancho={80} alt="Símbolo de kuadrAI" />
                <Text weight="semibold">Ícono</Text>
                <Text color="secondary">Bajo 100 px de ancho y espacios cuadrados.</Text>
              </Stack>
            </Card>
            <Card padding={6}>
              <Stack gap={3} hAlign="start">
                <Logo variante="sello" ancho={80} alt="Sello de kuadrAI" />
                <Text weight="semibold">Sello (secundario)</Text>
                <Text color="secondary">Estados “cuadrado ✓” y la app móvil.</Text>
              </Stack>
            </Card>
          </Grid>
          <Subseccion
            id="logo-favicon"
            titulo="Favicon e ícono de app"
            descripcion="PNG del concepto 1. El de 180 px es el apple-touch-icon; el de 512 px, el ícono de la app."
          >
            <Stack direction="horizontal" gap={6} wrap="wrap" vAlign="end">
              {[16, 32, 180, 512].map((tam) => (
                <Stack key={tam} gap={2} hAlign="center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/brand/kuadrai-favicon-concept1-${tam}.png`}
                    alt={`Favicon de kuadrAI de ${tam} × ${tam} px`}
                    width={Math.min(tam, 128)}
                    height={Math.min(tam, 128)}
                  />
                  <Text type="code" hasTabularNumbers>
                    {`${tam} px`}
                  </Text>
                </Stack>
              ))}
            </Stack>
          </Subseccion>
        </Seccion>

        <Divider />

        <Seccion id="paleta" titulo="Paleta y tokens">
          <Text as="p">
            Fuente de verdad: <Text type="code">brand/tokens.css</Text>, mapeada al tema Astryx en{" "}
            <Text type="code">kuadraiTheme.ts</Text>. En claro se usan los tonos “faded” de Gruvbox y en oscuro los “bright”. Cada
            muestra lee su valor real desde el navegador.
          </Text>
          {GRUPOS_COLOR.map((grupo) => (
            <Subseccion key={grupo.id} id={grupo.id} titulo={grupo.titulo} descripcion={grupo.descripcion}>
              <Grid columns={{ minWidth: 240 }} gap={4}>
                {grupo.colores.map((color) => (
                  <Swatch key={color.tokenTema} {...color} />
                ))}
              </Grid>
            </Subseccion>
          ))}
        </Seccion>

        <Divider />

        <Seccion id="tipografia" titulo="Tipografía">
          <Grid columns={{ minWidth: 300 }} gap={4}>
            <Card padding={6}>
              <Stack gap={3}>
                <Text weight="semibold">Bricolage Grotesque</Text>
                <Text color="secondary">Titulares en 800 y cuerpo en 400–600. Es la del wordmark “kuadr”.</Text>
                <Text size="2xl" weight="bold">
                  Tu plata, cuadrada al toque.
                </Text>
                <Text weight="semibold">Seminegrita 600: Cobros de la semana</Text>
                <Text>Regular 400: tu cliente pagó y la boleta calza.</Text>
              </Stack>
            </Card>
            <Card padding={6}>
              <Stack gap={3}>
                <Text weight="semibold">JetBrains Mono</Text>
                <Text color="secondary">
                  Montos, RUT, folios, referencias y cuentas, con cifras tabulares para que las columnas alineen. Es la del “AI” del
                  logo.
                </Text>
                <Text type="code" hasTabularNumbers size="2xl">
                  {formatearClp(clp(1250000))}
                </Text>
                <Text type="code" hasTabularNumbers>RUT {RUT_EJEMPLO}</Text>
                <Text type="code" hasTabularNumbers>Folio 000123 · Ref. KUA-0042</Text>
              </Stack>
            </Card>
          </Grid>
          <Subseccion id="tipografia-escala" titulo="Escala de títulos y texto" descripcion="Base de 15 px con razón 1,2.">
            <Stack gap={3}>
              {ESCALA.map((fila) => (
                <Stack key={fila.nombre} gap={1}>
                  <Stack direction="horizontal" gap={3} wrap="wrap">
                    <Text weight="semibold">{fila.nombre}</Text>
                    <Text type="code" color="secondary">
                      {fila.token}
                    </Text>
                  </Stack>
                  {fila.muestra}
                  <Divider />
                </Stack>
              ))}
            </Stack>
          </Subseccion>
        </Seccion>

        <Divider />

        <Seccion id="componentes" titulo="Componentes">
          <Subseccion
            id="componentes-botones"
            titulo="Botones"
            descripcion="Uno solo primario por vista. El deshabilitado explica por qué no se puede usar."
          >
            <Stack direction="horizontal" gap={3} wrap="wrap" vAlign="center">
              <Button variant="primary" label="Crear cobro" />
              <Button variant="secondary" label="Ver detalle" />
              <Button variant="ghost" label="Cancelar" />
              <Button variant="primary" label="Pagar en Payku" isDisabled />
            </Stack>
            <Text type="supporting">“Pagar en Payku” se habilita solo con días confirmados, boleta que calza y mandato vigente.</Text>
          </Subseccion>

          <Subseccion
            id="componentes-campos"
            titulo="Campos de formulario"
            descripcion="Label siempre visible, ayuda breve y errores que dicen cómo corregir."
          >
            <CamposDemo />
          </Subseccion>

          <Subseccion id="componentes-tarjeta" titulo="Tarjeta" descripcion="Para un ítem independiente, como un cobro.">
            <Card padding={6} maxWidth={420}>
              <Stack gap={3}>
                <Stack direction="horizontal" gap={3} hAlign="between" vAlign="center">
                  <Heading level={4}>Cobro KUA-0044</Heading>
                  <EstadoCobroBadge estado="conciliado" />
                </Stack>
                <Text color="secondary">Estudio Contable Sur · Asesoría tributaria</Text>
                <Text type="code" hasTabularNumbers size="2xl" weight="bold">
                  {formatearClp(clp(320500))}
                </Text>
                <Stack direction="horizontal" gap={2} vAlign="center">
                  <Icon icon="checkDouble" color="accent" />
                  <Text>Pago verificado en Payku y boleta calzada.</Text>
                </Stack>
                <Stack direction="horizontal" gap={2}>
                  <Button variant="secondary" label="Ver comprobante" size="sm" />
                </Stack>
              </Stack>
            </Card>
          </Subseccion>

          <Subseccion
            id="componentes-estados"
            titulo="Estados de cobro"
            descripcion="Etiqueta e ícono siempre juntos; el color refuerza, no informa solo."
          >
            <Stack direction="horizontal" gap={3} wrap="wrap">
              {ESTADOS_DEMO.map((estado) => (
                <EstadoCobroBadge key={estado} estado={estado} />
              ))}
            </Stack>
          </Subseccion>

          <Subseccion
            id="componentes-tabla"
            titulo="Tabla de cobros"
            descripcion="Montos en pesos chilenos, enteros, alineados a la derecha con cifras tabulares."
          >
            <TablaCobros cobros={COBROS} />
          </Subseccion>
        </Seccion>

        <Divider />

        <Seccion id="accesibilidad" titulo="Accesibilidad">
          <Stack as="ul" gap={3}>
            {PAUTAS_A11Y.map((pauta) => (
              <Stack as="li" key={pauta} direction="horizontal" gap={2} vAlign="start">
                <Icon icon="check" color="accent" />
                <Text>{pauta}</Text>
              </Stack>
            ))}
          </Stack>
        </Seccion>
      </Stack>
    </Stack>
  );
}
