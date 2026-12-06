import {
  calcularRetencion,
  ConsultaSiiSchema,
  DocumentoSiiSchema,
  FUENTE_PLAZOS,
  ObligacionSiiSchema,
  SiiNoDisponibleError,
  siguienteHabil,
  sumarDias,
  tasaRetencionBp,
  vencimientoF29,
  type ConsultaSii,
  type DocumentoSii,
  type ObligacionSii,
  type SiiConnector,
} from "@kuadrai/shared";
import { rutEmisorNormalizado, type BoletaHonorariosSii, type ContribuyenteSii, type FuenteBoletasHonorarios } from "./boletas-honorarios";
import { mulberry32, semillaDe, type Prng } from "./prng";
import { fechaEnSantiago } from "./fechas";

/**
 * MockSiiAdapter (§6.1): conector por defecto de la demo. Datos 100 % sintéticos
 * (nombres de fantasía, sin RUT) y deterministas por uid y por mes: el mismo
 * uid y el mismo período devuelven siempre los mismos documentos, así la
 * sincronización es idempotente. Nunca habla con sii.cl.
 */

export type PerfilSii = "pyme" | "freelancer";
export type CodigoErrorSii = SiiNoDisponibleError["codigo"];

export interface OpcionesMockSii {
  /** Latencia simulada en ms (por defecto 300). Usa 0 en tests. */
  latenciaMs?: number;
  /** Si se indica, toda llamada falla con `SiiNoDisponibleError(error)` después de la latencia. */
  error?: CodigoErrorSii;
  /** Perfil fijo o función del uid. Por defecto: uids conocidos del seed y, si no, según el hash del uid. */
  perfil?: PerfilSii | ((uid: string) => PerfilSii);
  /** Fecha de hoy "YYYY-MM-DD" (America/Santiago). Por defecto, la fecha actual. Fíjala en tests. */
  hoy?: string;
  /** Inyectable para tests: cómo esperar la latencia. */
  esperar?: (ms: number) => Promise<void>;
}

/** Aviso que acompaña a toda invoice de proveedor extranjero (§6.1: nunca afirmarlo). */
export const AVISO_IVA_DIGITAL =
  "Podría aplicar IVA a servicios digitales extranjeros: a revisar con el contador.";

export const FUENTE_TIPO_CAMBIO_DEMO = "Dólar observado, Banco Central de Chile (valor sintético de demo)";
export const FUENTE_OBLIGACIONES_MOCK = `Calendario SII ${FUENTE_PLAZOS} (montos sintéticos de demo)`;

/** Máximo de meses por consulta: evita que una consulta enorme genere miles de documentos. */
export const MAX_MESES_CONSULTA = 24;

const PERFILES_SEED: Readonly<Record<string, PerfilSii>> = {
  "seed-camila": "pyme",
  "seed-rodrigo": "pyme",
  "seed-paula": "freelancer",
  "seed-diego": "freelancer",
};

export function perfilPorDefecto(uid: string): PerfilSii {
  return PERFILES_SEED[uid] ?? (semillaDe(uid) % 2 === 0 ? "pyme" : "freelancer");
}

// Contrapartes de fantasía (sin RUT ni datos de personas reales).
const CLIENTES_PYME = [
  "Constructora Pehuén SpA",
  "Comercial Los Boldos Ltda.",
  "Inmobiliaria Cerro Alegre SpA",
  "Servicios Andinos SpA",
  "Panadería La Espiga",
] as const;
const PROVEEDORES = [
  "Distribuidora Quillay SpA",
  "Ferretería El Roble Ltda.",
  "Transportes Calafate SpA",
  "Arriendos Maitén SpA",
] as const;
const PRESTADORES = [
  "Prestador de diseño gráfico (honorarios)",
  "Prestadora de desarrollo web (honorarios)",
  "Asesoría contable (honorarios)",
] as const;
const CLIENTES_FREELANCER = [
  "Agencia Digital Copihue SpA",
  "Estudio Jurídico Lenga Ltda.",
  "Cliente persona natural",
  "Fundación Bosque Nativo",
] as const;
const EXTRANJEROS = [
  "Proveedor de software en la nube (EE. UU.)",
  "Plataforma de diseño en línea (Irlanda)",
  "Servicio de videollamadas (EE. UU.)",
] as const;
const CLIENTE_EXPORTACION = "Importadora Andes Trading LLC (EE. UU.)";

type EstadoPago = DocumentoSii["estadoPago"];
type TipoDoc = DocumentoSii["tipo"];

/** Documento generado más datos internos para calcular obligaciones (no salen del adapter). */
interface Generado {
  doc: DocumentoSii;
  /** Retención de honorarios asociada (BHE recibida o BTE emitida en pyme; BHE sin retención en freelancer = PPM). */
  retencion?: { monto: number; clase: "retenida_por_mi" | "ppm" };
}

function ivaDe(neto: number): number {
  return Math.round((neto * 19) / 100);
}

function desdeTotal(total: number): { neto: number; iva: number } {
  const neto = Math.round((total * 100) / 119);
  return { neto, iva: total - neto };
}

function ultimoDiaDelMes(periodo: string): number {
  const [y, m] = periodo.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Lista de períodos "YYYY-MM" entre dos fechas (incluidos), con tope. */
export function mesesEntre(desde: string, hasta: string, tope = MAX_MESES_CONSULTA): string[] {
  if (desde > hasta) return [];
  let [y, m] = desde.slice(0, 7).split("-").map(Number) as [number, number];
  const fin = hasta.slice(0, 7);
  const meses: string[] = [];
  while (meses.length < tope) {
    const p = `${y}-${String(m).padStart(2, "0")}`;
    if (p > fin) break;
    meses.push(p);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return meses;
}

function indiceMes(periodo: string): number {
  const [y, m] = periodo.split("-").map(Number) as [number, number];
  return (y - 2000) * 12 + (m - 1);
}

function estadoAleatorio(prng: Prng): EstadoPago {
  const r = prng.siguiente();
  if (r < 0.55) return "pagado";
  if (r < 0.85) return "pendiente";
  if (r < 0.95) return "pagado_parcial";
  return "anulado";
}

/** Tipo de cambio sintético con 2 decimales, como texto (sin float en el modelo). */
function tipoCambioSintetico(prng: Prng): { valor: string; centavos: number } {
  const entero = prng.entero(880, 990);
  const dec = prng.entero(0, 99);
  return { valor: `${entero}.${String(dec).padStart(2, "0")}`, centavos: entero * 100 + dec };
}

/** Convierte unidades menores (centavos de USD) a CLP entero con un solo redondeo. */
export function minorAClp(minor: number, tipoCambioCentavos: number): number {
  return Math.round((minor * tipoCambioCentavos) / 10_000);
}

/** Genera todos los documentos de un mes para un uid (independiente de la consulta). */
function generarMes(uid: string, periodo: string, perfil: PerfilSii): Generado[] {
  const prng = mulberry32(semillaDe(`${uid}|${periodo}|docs`));
  const ultimo = ultimoDiaDelMes(periodo);
  const baseFolio = 1000 + (semillaDe(uid) % 5000) * 10;
  let k = 0;
  const folio = () => String(baseFolio + indiceMes(periodo) * 50 + k++);
  const fecha = () => `${periodo}-${String(prng.entero(1, ultimo)).padStart(2, "0")}`;
  const miles = (min: number, max: number) => prng.entero(min, max) * 1000;
  const out: Generado[] = [];

  const agregar = (
    tipo: TipoDoc,
    direccion: "emitido" | "recibido",
    contraparteNombre: string,
    montos: { neto: number; iva: number; exento: number },
    estadoPago: EstadoPago,
    extra: Partial<DocumentoSii> = {},
    retencion?: Generado["retencion"],
  ) => {
    out.push({
      doc: {
        tipo,
        direccion,
        folio: folio(),
        fechaEmision: fecha(),
        contraparteNombre,
        neto: montos.neto,
        iva: montos.iva,
        exento: montos.exento,
        total: montos.neto + montos.iva + montos.exento,
        moneda: "CLP",
        estadoPago,
        origen: "mock",
        ...extra,
      },
      ...(retencion ? { retencion } : {}),
    });
  };

  const honorarios = (codigo: "BHE" | "BTE", direccion: "emitido" | "recibido", nombre: string, bruto: number, retencion?: Generado["retencion"]) =>
    // Como en el seed: neto = bruto, sin IVA; la retención se informa aparte (obligación).
    agregar({ clase: "honorarios", codigo }, direccion, nombre, { neto: bruto, iva: 0, exento: 0 }, estadoAleatorio(prng), {}, retencion);

  const invoiceExtranjera = () => {
    const minor = prng.entero(15, 99) * 100 + prng.elegir([0, 99]);
    const tc = tipoCambioSintetico(prng);
    const clp = minorAClp(minor, tc.centavos);
    const f = fecha();
    out.push({
      doc: {
        // No es DTE: en la vida real llega por PDF/OCR; el IVA va en 0 y se avisa "a revisar con el contador".
        tipo: { clase: "invoice_extranjera" },
        direccion: "recibido",
        folio: `INV-${folio()}`,
        fechaEmision: f,
        contraparteNombre: prng.elegir(EXTRANJEROS),
        neto: clp,
        iva: 0,
        exento: 0,
        total: clp,
        moneda: "USD",
        montoMonedaOriginalMinor: minor,
        tipoCambio: { valor: tc.valor, fecha: f, fuente: FUENTE_TIPO_CAMBIO_DEMO },
        estadoPago: prng.probabilidad(0.8) ? "pagado" : "pendiente",
        origen: "mock",
      },
    });
  };

  if (perfil === "pyme") {
    for (let i = 0, n = prng.entero(2, 3); i < n; i++) {
      const neto = miles(150, 1800);
      agregar({ clase: "dte", codigo: 33 }, "emitido", prng.elegir(CLIENTES_PYME), { neto, iva: ivaDe(neto), exento: 0 }, estadoAleatorio(prng));
    }
    for (let i = 0, n = prng.entero(1, 2); i < n; i++) {
      const neto = miles(60, 900);
      agregar({ clase: "dte", codigo: 33 }, "recibido", prng.elegir(PROVEEDORES), { neto, iva: ivaDe(neto), exento: 0 }, estadoAleatorio(prng));
    }
    if (prng.probabilidad(0.7)) {
      agregar({ clase: "dte", codigo: 34 }, "recibido", prng.elegir(PROVEEDORES), { neto: 0, iva: 0, exento: miles(40, 300) }, estadoAleatorio(prng));
    }
    for (let i = 0, n = prng.entero(1, 2); i < n; i++) {
      agregar({ clase: "dte", codigo: 39 }, "emitido", "Consumidor final", { ...desdeTotal(miles(8, 60)), exento: 0 }, "pagado");
    }
    if (prng.probabilidad(0.5)) {
      agregar({ clase: "dte", codigo: 41 }, "emitido", "Consumidor final", { neto: 0, iva: 0, exento: miles(5, 40) }, "pagado");
    }
    if (prng.probabilidad(0.6)) {
      // Guía de despacho de traslado: no es venta, no genera cobro.
      agregar({ clase: "dte", codigo: 52 }, "emitido", prng.elegir(CLIENTES_PYME), { neto: 0, iva: 0, exento: 0 }, "pagado");
    }
    if (prng.probabilidad(0.3)) {
      const neto = miles(10, 80);
      agregar({ clase: "dte", codigo: 56 }, "emitido", prng.elegir(CLIENTES_PYME), { neto, iva: ivaDe(neto), exento: 0 }, "pendiente");
    }
    if (prng.probabilidad(0.4)) {
      const neto = miles(20, 150);
      agregar({ clase: "dte", codigo: 61 }, "emitido", prng.elegir(CLIENTES_PYME), { neto, iva: ivaDe(neto), exento: 0 }, "pendiente");
    }
    if (prng.probabilidad(0.5)) {
      const minor = prng.entero(800, 5000) * 100;
      const tc = tipoCambioSintetico(prng);
      const clp = minorAClp(minor, tc.centavos);
      const f = fecha();
      out.push({
        doc: {
          tipo: { clase: "dte", codigo: 110 },
          direccion: "emitido",
          folio: folio(),
          fechaEmision: f,
          contraparteNombre: CLIENTE_EXPORTACION,
          neto: 0,
          iva: 0,
          exento: clp,
          total: clp,
          moneda: "USD",
          montoMonedaOriginalMinor: minor,
          tipoCambio: { valor: tc.valor, fecha: f, fuente: FUENTE_TIPO_CAMBIO_DEMO },
          estadoPago: estadoAleatorio(prng),
          origen: "mock",
        },
      });
    }
    for (let i = 0, n = prng.entero(1, 2); i < n; i++) {
      const bruto = miles(200, 900);
      honorarios("BHE", "recibido", prng.elegir(PRESTADORES), bruto, { monto: retencionDe(bruto, periodo), clase: "retenida_por_mi" });
    }
    if (prng.probabilidad(0.35)) {
      const bruto = miles(80, 300);
      honorarios("BTE", "emitido", "Prestador sin inicio de actividades", bruto, { monto: retencionDe(bruto, periodo), clase: "retenida_por_mi" });
    }
    invoiceExtranjera();
  } else {
    for (let i = 0, n = prng.entero(2, 4); i < n; i++) {
      const bruto = miles(250, 1200);
      const conRetencion = prng.probabilidad(0.7);
      honorarios(
        "BHE",
        "emitido",
        conRetencion ? prng.elegir(CLIENTES_FREELANCER.filter((c) => c !== "Cliente persona natural")) : "Cliente persona natural",
        bruto,
        conRetencion ? undefined : { monto: retencionDe(bruto, periodo), clase: "ppm" },
      );
    }
    if (prng.probabilidad(0.2)) {
      honorarios("BTE", "recibido", prng.elegir(CLIENTES_FREELANCER.slice(0, 2)), miles(100, 300));
    }
    if (prng.probabilidad(0.6)) {
      const neto = miles(30, 250);
      agregar({ clase: "dte", codigo: 33 }, "recibido", prng.elegir(PROVEEDORES), { neto, iva: ivaDe(neto), exento: 0 }, estadoAleatorio(prng));
    }
    if (prng.probabilidad(0.3)) {
      agregar({ clase: "dte", codigo: 34 }, "recibido", "Centro de capacitación Ulmo", { neto: 0, iva: 0, exento: miles(50, 200) }, estadoAleatorio(prng));
    }
    invoiceExtranjera();
  }
  return out;
}

function retencionDe(bruto: number, periodo: string): number {
  return calcularRetencion(bruto, tasaRetencionBp(`${periodo}-01`)).retencion;
}

function obligacionesMes(uid: string, periodo: string, perfil: PerfilSii, hoy: string): ObligacionSii[] {
  const generados = generarMes(uid, periodo, perfil);
  const prng = mulberry32(semillaDe(`${uid}|${periodo}|obl`));
  const vence = vencimientoF29(periodo, true);
  const estado = (vencimiento: string): ObligacionSii["estado"] =>
    vencimiento >= hoy ? "pendiente" : prng.probabilidad(0.75) ? "pagada" : "vencida";
  const out: ObligacionSii[] = [];

  if (perfil === "pyme") {
    let debito = 0;
    let credito = 0;
    for (const { doc } of generados) {
      if (doc.tipo.clase !== "dte" || doc.estadoPago === "anulado") continue;
      const signo = doc.tipo.codigo === 61 ? -1 : 1;
      if (doc.direccion === "emitido") debito += signo * doc.iva;
      else credito += signo * doc.iva;
    }
    out.push({
      tipo: "F29",
      descripcion: `IVA del período ${periodo} (débito menos crédito, estimado)`,
      periodo,
      vencimiento: vence,
      monto: Math.max(0, debito - credito),
      estado: estado(vence),
      fuente: FUENTE_OBLIGACIONES_MOCK,
    });
    const retenido = generados.reduce((s, g) => s + (g.retencion?.clase === "retenida_por_mi" ? g.retencion.monto : 0), 0);
    if (retenido > 0) {
      out.push({
        tipo: "retencion",
        descripcion: `Retención de honorarios del período ${periodo} (se declara en el F29)`,
        periodo,
        vencimiento: vence,
        monto: retenido,
        estado: estado(vence),
        fuente: FUENTE_OBLIGACIONES_MOCK,
      });
    }
    if (prng.probabilidad(0.15)) {
      const venceGiro = siguienteHabil(sumarDias(vence, 30));
      out.push({
        tipo: "giro",
        descripcion: `Giro pendiente por diferencia de IVA del período ${periodo} (demo)`,
        periodo,
        vencimiento: venceGiro,
        monto: prng.entero(30, 200) * 1000,
        estado: estado(venceGiro),
        fuente: FUENTE_OBLIGACIONES_MOCK,
      });
    }
  } else {
    const ppm = generados.reduce((s, g) => s + (g.retencion?.clase === "ppm" ? g.retencion.monto : 0), 0);
    if (ppm > 0) {
      out.push({
        tipo: "ppm",
        descripcion: `PPM por boletas sin retención del período ${periodo} (bolsa de impuestos)`,
        periodo,
        vencimiento: vence,
        monto: ppm,
        estado: estado(vence),
        fuente: FUENTE_OBLIGACIONES_MOCK,
      });
    }
  }
  return out;
}

function esperarPorDefecto(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MockSiiAdapter implements SiiConnector, FuenteBoletasHonorarios {
  readonly nombre = "mock" as const;
  private readonly opciones: OpcionesMockSii;

  constructor(opciones: OpcionesMockSii = {}) {
    this.opciones = opciones;
  }

  private perfil(uid: string): PerfilSii {
    const p = this.opciones.perfil;
    if (typeof p === "function") return p(uid);
    return p ?? perfilPorDefecto(uid);
  }

  private hoy(): string {
    return this.opciones.hoy ?? fechaEnSantiago(Date.now());
  }

  private async simularRed(): Promise<void> {
    const ms = this.opciones.latenciaMs ?? 300;
    if (ms > 0) await (this.opciones.esperar ?? esperarPorDefecto)(ms);
    if (this.opciones.error) throw new SiiNoDisponibleError(this.opciones.error);
  }

  async listarDocumentos(consulta: ConsultaSii): Promise<DocumentoSii[]> {
    const c = ConsultaSiiSchema.parse(consulta);
    await this.simularRed();
    const hoy = this.hoy();
    const hasta = c.hasta < hoy ? c.hasta : hoy; // el mock no inventa documentos del futuro
    const perfil = this.perfil(c.uid);
    const docs: DocumentoSii[] = [];
    for (const periodo of mesesEntre(c.desde, hasta)) {
      for (const { doc } of generarMes(c.uid, periodo, perfil)) {
        if (doc.fechaEmision < c.desde || doc.fechaEmision > hasta) continue;
        if (c.direccion !== "todos" && doc.direccion !== c.direccion) continue;
        docs.push(DocumentoSiiSchema.parse(doc));
      }
    }
    return docs.sort((a, b) => (a.fechaEmision === b.fechaEmision ? a.folio.localeCompare(b.folio) : b.fechaEmision.localeCompare(a.fechaEmision)));
  }

  /**
   * BHE emitidas por el contribuyente (T-46), con el RUT del emisor aparte. En la
   * demo el emisor de una BHE emitida es el propio contribuyente con que se
   * consulta (como en el SII real, quien inició sesión). Si su RUT no se conoce o
   * no pasa el módulo 11, va `rutEmisor: null` y `emisorVerificado: false`.
   * Mismos documentos (y mismo orden) que `listarDocumentos`; las anuladas no van.
   */
  async listarBoletasEmitidas(consulta: ConsultaSii, contribuyente: ContribuyenteSii): Promise<BoletaHonorariosSii[]> {
    const c = ConsultaSiiSchema.parse(consulta);
    await this.simularRed();
    const hoy = this.hoy();
    const hasta = c.hasta < hoy ? c.hasta : hoy;
    const perfil = this.perfil(c.uid);
    const rutEmisor = rutEmisorNormalizado(contribuyente.rut);
    const out: BoletaHonorariosSii[] = [];
    for (const periodo of mesesEntre(c.desde, hasta)) {
      for (const { doc, retencion } of generarMes(c.uid, periodo, perfil)) {
        if (doc.tipo.clase !== "honorarios" || doc.tipo.codigo !== "BHE" || doc.direccion !== "emitido") continue;
        if (doc.estadoPago === "anulado" || doc.fechaEmision < c.desde || doc.fechaEmision > hasta) continue;
        out.push({
          documento: DocumentoSiiSchema.parse(doc),
          rutEmisor,
          emisorVerificado: rutEmisor !== null,
          // Sin retención del cliente, la persona paga PPM (bolsa de impuestos).
          conRetencion: retencion?.clase !== "ppm",
        });
      }
    }
    return out.sort((a, b) =>
      a.documento.fechaEmision === b.documento.fechaEmision ? a.documento.folio.localeCompare(b.documento.folio) : b.documento.fechaEmision.localeCompare(a.documento.fechaEmision),
    );
  }

  async listarObligaciones(consulta: ConsultaSii): Promise<ObligacionSii[]> {
    const c = ConsultaSiiSchema.parse(consulta);
    await this.simularRed();
    const hoy = this.hoy();
    const perfil = this.perfil(c.uid);
    const out: ObligacionSii[] = [];
    for (const periodo of mesesEntre(c.desde, c.hasta)) {
      for (const o of obligacionesMes(c.uid, periodo, perfil, hoy)) out.push(ObligacionSiiSchema.parse(o));
    }
    return out.sort((a, b) => a.vencimiento.localeCompare(b.vencimiento));
  }
}

/** Avisos que la UI muestra junto a un documento (sin afirmar el tratamiento tributario). */
export function avisosDocumento(doc: Pick<DocumentoSii, "tipo">): string[] {
  return doc.tipo.clase === "invoice_extranjera" ? [AVISO_IVA_DIGITAL] : [];
}
