/**
 * Contrato del registro de perfil (T-55): entrada de `crearPerfil`, respuestas y
 * textos. Sin `server-only`: el formulario del cliente (carril D) importa los
 * tipos y los mensajes. El servidor vuelve a validar todo; nada de lo que manda
 * el cliente se cree. Detalle para el frontend en `docs/registro-frontend.md`.
 */
import { z } from "zod";
import { TipoContribuyenteSchema } from "@kuadrai/shared";

export const MAX_NOMBRE_VISIBLE = 80;
const MAX_LARGO_RUT = 20;
const MAX_VERSION_PRIVACIDAD = 32;

/**
 * Versión del aviso de privacidad que el servidor acepta (auditoría T-55, M1): el
 * cliente no elige qué texto aceptó. Cambiarla junto con el texto publicado.
 * Mientras el texto legal no exista, el registro debe seguir cerrado.
 */
export const VERSION_PRIVACIDAD_VIGENTE = "2026-12-v1";

/**
 * Roles que una persona puede elegir al registrarse. "contador" NO está: ese rol
 * da acceso a datos de terceros y solo lo asigna el equipo.
 */
export const ROLES_REGISTRO = ["freelancer", "pyme"] as const;
export type RolRegistro = (typeof ROLES_REGISTRO)[number];

// Control (C0, DEL, C1), marcas y aislantes bidi, ancho cero, BOM y guion suave.
const INVISIBLES = /[\u0000-\u001F\u007F-\u009F­؜​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/**
 * Sanea el nombre que se muestra en la app: NFC, sin caracteres de control,
 * bidi ni de ancho cero (spoofing), espacios colapsados y recortado.
 */
export function sanearNombreVisible(texto: string): string {
  return texto.normalize("NFC").replace(INVISIBLES, "").replace(/\s+/g, " ").trim();
}

export const MENSAJES_PERFIL = {
  registroCerrado: "El registro todavía no está abierto.",
  entradaInvalida: "Revisa los datos del formulario.",
  nombreVacio: "Escribe tu nombre.",
  nombreLargo: `Tu nombre puede tener hasta ${MAX_NOMBRE_VISIBLE} letras.`,
  rolInvalido: "Elige si eres freelancer o pyme.",
  tipoContribuyente: "Elige si eres persona natural o empresa.",
  siNo: "Elige sí o no.",
  rutInvalido: "Revisa tu RUT: no es válido.",
  privacidad: "Para seguir, tienes que aceptar el aviso de privacidad.",
  /** Genérico a propósito: no confirma si el RUT existe ni a quién pertenece. */
  rutNoDisponible: "No pudimos crear tu perfil con ese RUT. Si crees que es un error, escríbenos.",
  limite: "Hiciste muchos intentos. Vuelve a intentarlo mañana.",
  creado: "Listo, creamos tu perfil.",
  yaExiste: "Ya tienes un perfil creado.",
  error: "No pudimos crear tu perfil. Inténtalo de nuevo en un rato.",
  /** El perfil quedó guardado pero faltó activar el acceso: reintentar lo arregla. */
  errorClaims: "Guardamos tu perfil, pero no pudimos terminar. Vuelve a intentarlo en un rato.",
} as const;

const siNo = z.boolean({ error: MENSAJES_PERFIL.siNo });

export const EntradaCrearPerfilSchema = z.strictObject({
  nombreVisible: z
    .string({ error: MENSAJES_PERFIL.nombreVacio })
    .max(MAX_NOMBRE_VISIBLE * 4, MENSAJES_PERFIL.nombreLargo)
    .transform(sanearNombreVisible)
    .pipe(z.string().min(1, MENSAJES_PERFIL.nombreVacio).max(MAX_NOMBRE_VISIBLE, MENSAJES_PERFIL.nombreLargo)),
  rol: z.enum(ROLES_REGISTRO, { error: MENSAJES_PERFIL.rolInvalido }),
  tipoContribuyente: z.enum(TipoContribuyenteSchema.options, { error: MENSAJES_PERFIL.tipoContribuyente }),
  llevaContabilidad: siNo,
  inicioActividades: siNo,
  rut: z.string({ error: MENSAJES_PERFIL.rutInvalido }).max(MAX_LARGO_RUT, MENSAJES_PERFIL.rutInvalido),
  aceptaPrivacidad: z.literal(true, { error: MENSAJES_PERFIL.privacidad }),
  versionPrivacidad: z
    .string({ error: MENSAJES_PERFIL.privacidad })
    .trim()
    .min(1, MENSAJES_PERFIL.privacidad)
    .max(MAX_VERSION_PRIVACIDAD, MENSAJES_PERFIL.privacidad)
    .regex(/^[A-Za-z0-9._-]+$/, MENSAJES_PERFIL.privacidad)
    .refine((v) => v === VERSION_PRIVACIDAD_VIGENTE, MENSAJES_PERFIL.privacidad),
});
export type EntradaCrearPerfil = z.input<typeof EntradaCrearPerfilSchema>;

export type CampoPerfil = keyof z.infer<typeof EntradaCrearPerfilSchema>;

export type ResultadoCrearPerfil =
  | {
      ok: true;
      /**
       * `true`: cambiaron los roles del usuario. El cliente DEBE renovar la sesión:
       * `await user.getIdToken(true)` y volver a hacer POST /api/session con ese token.
       * `false`: el perfil ya existía y los roles ya estaban en la sesión.
       */
      renovarSesion: boolean;
      mensaje: string;
    }
  | { ok: false; mensaje: string; campo?: CampoPerfil };

export interface EstadoPerfil {
  /** Existe `users/{uid}`. */
  tienePerfil: boolean;
  /** La sesión actual trae al menos un rol (custom claims). */
  tieneRoles: boolean;
  /** Si `crearPerfil` aceptaría un registro en este entorno. */
  registroAbierto: boolean;
}
