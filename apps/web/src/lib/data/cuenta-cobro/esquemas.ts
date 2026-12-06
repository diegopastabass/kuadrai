/**
 * Entradas, textos y estados de la cuenta de cobro (T-44a, ADR-0008).
 * Sin `server-only`: el formulario del cliente importa tipos, textos y la
 * validación para avisar antes de enviar. El servidor vuelve a validar todo.
 */
import { z } from "zod";
import { esRutValido, normalizarRut, TipoCuentaBancariaSchema, type PayoutAccount } from "@kuadrai/shared";
import type { ReglaLimite } from "@/lib/data/documentos/limite";
import { bancoPorCodigo, CODIGO_BANCO_ESTADO } from "./bancos";

export const RUTA_CUENTA_COBRO = "/cuenta-cobro";
export const URL_REAUTENTICAR = `/login?next=${encodeURIComponent(RUTA_CUENTA_COBRO)}`;

/** 3 registros por día (`rateLimits/{uid}.cuentaCobro`): cambiar de cuenta seguido es señal de fraude (T-44c). */
export const LIMITE_REGISTRAR_CUENTA: ReglaLimite = { max: 3, ventanaMs: 86_400_000 };
/** 30 bajas por hora (`rateLimits/{uid}.revocarCuentaCobro`). */
export const LIMITE_REVOCAR_CUENTA: ReglaLimite = { max: 30, ventanaMs: 3_600_000 };

export const MAX_DIGITOS_CUENTA = 20;
export const MAX_DIGITOS_CUENTA_BANCO_ESTADO = 12;
export const MIN_DIGITOS_CUENTA = 4;
export const MAX_NOMBRE_TITULAR = 100;

export const ETIQUETAS_TIPO_CUENTA: Record<PayoutAccount["tipoCuenta"], { opcion: string; corta: string }> = {
  "1": { opcion: "Cuenta corriente", corta: "Cuenta corriente" },
  "2": { opcion: "Cuenta vista o Cuenta RUT", corta: "Cuenta vista" },
  "3": { opcion: "Cuenta de ahorro", corta: "Cuenta de ahorro" },
};

export const MENSAJES_CUENTA_COBRO = {
  reautenticar: "Por seguridad, vuelve a iniciar sesión para registrar tu cuenta",
  /** Neutro a propósito: no revela si la cuenta está registrada por otra persona (señal de cuenta mula). */
  rechazoNeutro: "No pudimos registrar esta cuenta. Escríbenos si crees que es un error.",
  titularDistinto: "La cuenta tiene que estar a tu nombre: el RUT del titular no es el de tu perfil.",
  registrada: "Listo, guardamos tu cuenta cifrada. La pyme solo verá el banco y los últimos 4 dígitos.",
  reemplazada: "Listo, guardamos tu nueva cuenta cifrada y dimos de baja la anterior.",
  revocada: "Listo, diste de baja tu cuenta. No recibirás pagos en ella.",
  noEncontrada: "No encontramos esa cuenta.",
  errorGuardar: "No pudimos guardar tu cuenta. Inténtalo de nuevo en un momento.",
  errorRevocar: "No pudimos dar de baja tu cuenta. Inténtalo de nuevo en un momento.",
  revisaCampos: "Revisa los campos marcados.",
} as const;

export type EstadoCuentaCobro =
  | { estado: "inicial" }
  | { estado: "ok"; mensaje: string }
  | { estado: "reautenticar"; mensaje: string }
  | { estado: "error"; mensaje: string; porCampo?: Partial<Record<CampoCuenta, string>> };

export const ESTADO_INICIAL_CUENTA_COBRO: EstadoCuentaCobro = { estado: "inicial" };

export type CampoCuenta = "bancoCodigo" | "tipoCuenta" | "numeroCuenta" | "titularNombre" | "titularRut";

/** Quita espacios, guiones y puntos que la gente copia desde su banco. Lo demás debe ser dígito. */
export function limpiarNumeroCuenta(texto: string): string {
  return texto.replace(/[\s.-]/g, "");
}

/** Colapsa espacios. */
export function normalizarNombre(texto: string): string {
  return texto.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** Letras (con tildes), espacios, punto, apóstrofo y guion: sin caracteres de control ni símbolos raros. */
const NOMBRE_VALIDO = /^[\p{L}][\p{L}\p{M} .'-]*$/u;

/**
 * Entrada de `registrarCuentaCobro`. Devuelve datos ya normalizados:
 * banco con nombre de la lista, número solo con dígitos, RUT "12345678-5".
 */
export const EntradaRegistrarCuentaSchema = z
  .strictObject({
    bancoCodigo: z.string().max(8),
    tipoCuenta: z.string().max(2),
    numeroCuenta: z.string().max(40),
    titularNombre: z.string().max(200),
    titularRut: z.string().max(20),
  })
  .transform((e, ctx) => {
    const banco = bancoPorCodigo(e.bancoCodigo);
    if (!banco) ctx.addIssue({ code: "custom", path: ["bancoCodigo"], message: "Elige tu banco de la lista." });

    const tipo = TipoCuentaBancariaSchema.safeParse(e.tipoCuenta);
    if (!tipo.success) ctx.addIssue({ code: "custom", path: ["tipoCuenta"], message: "Elige el tipo de cuenta." });

    const numero = limpiarNumeroCuenta(e.numeroCuenta);
    const maxDigitos = e.bancoCodigo === CODIGO_BANCO_ESTADO ? MAX_DIGITOS_CUENTA_BANCO_ESTADO : MAX_DIGITOS_CUENTA;
    if (!/^\d+$/.test(numero)) {
      ctx.addIssue({ code: "custom", path: ["numeroCuenta"], message: "Escribe el número de cuenta solo con dígitos." });
    } else if (numero.length < MIN_DIGITOS_CUENTA || numero.length > maxDigitos) {
      ctx.addIssue({
        code: "custom",
        path: ["numeroCuenta"],
        message: `El número de cuenta debe tener entre ${MIN_DIGITOS_CUENTA} y ${maxDigitos} dígitos${e.bancoCodigo === CODIGO_BANCO_ESTADO ? " en BancoEstado" : ""}.`,
      });
    }

    const nombre = normalizarNombre(e.titularNombre);
    if (nombre.length < 3 || nombre.length > MAX_NOMBRE_TITULAR || !NOMBRE_VALIDO.test(nombre)) {
      ctx.addIssue({ code: "custom", path: ["titularNombre"], message: "Escribe el nombre del titular como aparece en el banco." });
    }

    const rut = esRutValido(e.titularRut) ? normalizarRut(e.titularRut) : null;
    if (!rut) ctx.addIssue({ code: "custom", path: ["titularRut"], message: "El RUT no es válido: revisa el dígito verificador." });

    if (!banco || !tipo.success || !rut) return z.NEVER;
    return { bancoCodigo: banco.codigo, bancoNombre: banco.nombre, tipoCuenta: tipo.data, numeroCuenta: numero, titularNombre: nombre, titularRut: rut };
  });

export type EntradaRegistrarCuenta = z.output<typeof EntradaRegistrarCuentaSchema>;

export const EntradaRevocarCuentaSchema = z.strictObject({
  cuentaId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});

/** Errores de Zod → primer mensaje por campo. */
export function erroresPorCampo(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): Partial<Record<CampoCuenta, string>> {
  const out: Partial<Record<CampoCuenta, string>> = {};
  for (const i of issues) {
    const campo = String(i.path[0] ?? "") as CampoCuenta;
    if (campo && !out[campo]) out[campo] = i.message;
  }
  return out;
}

/** Lo único que se muestra de una cuenta: "Banco de Chile ••• 1234 · Cuenta vista". */
export interface VistaCuentaCobro {
  id: string;
  bancoNombre: string;
  ultimos4: string;
  tipoEtiqueta: string;
  registradaEn: number;
}

export function textoCuenta(v: Pick<VistaCuentaCobro, "bancoNombre" | "ultimos4" | "tipoEtiqueta">): string {
  return `${v.bancoNombre} ••• ${v.ultimos4} · ${v.tipoEtiqueta}`;
}
