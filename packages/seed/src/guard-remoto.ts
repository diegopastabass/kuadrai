/**
 * Validación PURA del seed remoto (T-51): carga los datos sintéticos de la demo en el
 * proyecto real (p. ej. `kuadrai`), ejecutado a mano por una persona con ADC.
 *
 * - Exige `--proyecto <id>` y `--confirmo-proyecto-real <id>` iguales.
 * - Rechaza proyectos `demo-*` (para eso está `pnpm seed`) y cualquier emulador configurado.
 * - Exige la KEK (`KUADRAI_KEK_B64`) y los peppers de App Hosting (≥ 32 bytes, distintos
 *   entre sí y de los de demo), y `KUADRAI_DEMO_PASSWORD` (≥ 12, distinta de la del emulador).
 * - Los mensajes de error NUNCA incluyen el valor de un secreto ni la contraseña.
 */
import { crearSealer, EnvKeyWrapper, KekInvalidaError, VARIABLE_KEK, type FieldSealer } from "@kuadrai/crypto";
import { CLAVE_DEMO_EMULADOR, PEPPER_BLIND_INDEX_DEMO, PEPPER_TOKENS_DEMO } from "./credenciales-demo";
import type { PeppersSeed } from "./generar";

export const VARIABLE_PEPPER_BLIND_INDEX = "KUADRAI_PEPPER_BLIND_INDEX";
export const VARIABLE_PEPPER_TOKENS = "KUADRAI_PEPPER_TOKENS";
export const VARIABLE_DEMO_PASSWORD = "KUADRAI_DEMO_PASSWORD";

const LARGO_MIN_PEPPER = 32;
const LARGO_MIN_PASSWORD = 12;
/** Formato de id de proyecto de GCP: 6 a 30 caracteres, minúsculas, dígitos y guiones. */
const ID_PROYECTO = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

const VARIABLES_EMULADOR = [
  "FIRESTORE_EMULATOR_HOST",
  "FIREBASE_AUTH_EMULATOR_HOST",
  "FIREBASE_STORAGE_EMULATOR_HOST",
  "FIREBASE_EMULATOR_HUB",
] as const;

export interface ConfigRemota {
  projectId: string;
  /** `--simular`: solo valida y cuenta lo que escribiría. */
  simular: boolean;
  peppers: PeppersSeed;
  /** Contraseña de los usuarios de demo. Nunca se imprime. */
  password: string;
}

export type ResultadoRemoto = { ok: true; config: ConfigRemota } | { ok: false; errores: string[] };

interface Argumentos {
  proyecto?: string;
  confirmo?: string;
  simular: boolean;
  errores: string[];
}

/** Acepta `--flag valor` y `--flag=valor`. Cualquier otro argumento es un error. */
function leerArgumentos(argv: readonly string[]): Argumentos {
  const out: Argumentos = { simular: false, errores: [] };
  const conValor = new Map<string, "proyecto" | "confirmo">([
    ["--proyecto", "proyecto"],
    ["--confirmo-proyecto-real", "confirmo"],
  ]);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") continue; // separador que agregan pnpm/tsx
    if (arg === "--simular") {
      out.simular = true;
      continue;
    }
    const igual = arg.indexOf("=");
    const nombre = igual >= 0 ? arg.slice(0, igual) : arg;
    const clave = conValor.get(nombre);
    if (!clave) {
      out.errores.push("Argumento desconocido. Usa --proyecto <id> --confirmo-proyecto-real <id> [--simular].");
      continue;
    }
    let valor: string | undefined;
    if (igual >= 0) valor = arg.slice(igual + 1);
    else if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) valor = argv[++i];
    if (!valor?.trim()) {
      out.errores.push(`Falta el valor de ${nombre}.`);
      continue;
    }
    if (out[clave] !== undefined) {
      out.errores.push(`${nombre} aparece más de una vez.`);
      continue;
    }
    out[clave] = valor.trim();
  }
  return out;
}

function validarPepper(nombre: string, valor: string | undefined, demo: string, errores: string[]): string | undefined {
  if (!valor) {
    errores.push(`Falta ${nombre}: léelo de Secret Manager (debe ser el mismo de App Hosting).`);
    return undefined;
  }
  if (Buffer.byteLength(valor, "utf8") < LARGO_MIN_PEPPER) {
    errores.push(`${nombre} es muy corto: debe tener al menos ${LARGO_MIN_PEPPER} bytes.`);
    return undefined;
  }
  if (valor === demo) {
    errores.push(`${nombre} es el pepper de demo de los emuladores: usa el de Secret Manager.`);
    return undefined;
  }
  return valor;
}

/**
 * Valida argumentos y entorno del seed remoto. No hace I/O ni lee nada fuera de `argv` y `env`.
 * La KEK se valida construyendo `EnvKeyWrapper` (formato, 32 bytes, no la de prueba) y se descarta.
 */
export function validarEntornoRemoto(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): ResultadoRemoto {
  const args = leerArgumentos(argv);
  const errores = [...args.errores];

  // ---- Proyecto
  if (!args.proyecto) errores.push("Falta --proyecto <id>.");
  if (!args.confirmo) errores.push("Falta --confirmo-proyecto-real <id> (repite el id del proyecto para confirmar).");
  if (args.proyecto && args.confirmo && args.proyecto !== args.confirmo) {
    errores.push("--proyecto y --confirmo-proyecto-real no coinciden.");
  }
  const projectId = args.proyecto;
  if (projectId) {
    if (projectId.startsWith("demo-")) {
      errores.push("El proyecto empieza con \"demo-\": para los emuladores usa `pnpm seed`, no el seed remoto.");
    } else if (!ID_PROYECTO.test(projectId)) {
      errores.push("--proyecto no tiene el formato de un id de proyecto de GCP.");
    }
    for (const v of ["GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT"] as const) {
      const actual = env[v]?.trim();
      if (actual && actual !== projectId) errores.push(`${v} apunta a otro proyecto: quítala o haz que coincida con --proyecto.`);
    }
  }

  // ---- Emuladores: el seed remoto nunca corre con un emulador configurado
  for (const v of VARIABLES_EMULADOR) {
    if (env[v]?.trim()) errores.push(`${v} está definida: el seed remoto no corre contra emuladores. Quítala de la sesión.`);
  }

  // ---- KEK (se valida y se descarta; el CLI vuelve a construir el wrapper)
  try {
    new EnvKeyWrapper(env);
  } catch (e) {
    if (e instanceof KekInvalidaError) errores.push(`${e.message} (debe ser la KEK de App Hosting).`);
    else errores.push(`${VARIABLE_KEK} inválida.`);
  }

  // ---- Peppers
  const blindIndex = validarPepper(VARIABLE_PEPPER_BLIND_INDEX, env[VARIABLE_PEPPER_BLIND_INDEX], PEPPER_BLIND_INDEX_DEMO, errores);
  const tokens = validarPepper(VARIABLE_PEPPER_TOKENS, env[VARIABLE_PEPPER_TOKENS], PEPPER_TOKENS_DEMO, errores);
  if (blindIndex && tokens && blindIndex === tokens) {
    errores.push(`${VARIABLE_PEPPER_BLIND_INDEX} y ${VARIABLE_PEPPER_TOKENS} son iguales: deben ser secretos distintos.`);
  }
  const demoCruzado =
    (blindIndex !== undefined && blindIndex === PEPPER_TOKENS_DEMO) || (tokens !== undefined && tokens === PEPPER_BLIND_INDEX_DEMO);
  if (demoCruzado) errores.push("Un pepper es un valor de demo de los emuladores: usa los de Secret Manager.");

  // ---- Contraseña de los usuarios de demo (nunca se imprime)
  const password = env[VARIABLE_DEMO_PASSWORD];
  if (!password) {
    errores.push(`Falta ${VARIABLE_DEMO_PASSWORD}: la contraseña de los usuarios de demo en el proyecto real.`);
  } else if ([...password].length < LARGO_MIN_PASSWORD) {
    errores.push(`${VARIABLE_DEMO_PASSWORD} es muy corta: al menos ${LARGO_MIN_PASSWORD} caracteres.`);
  } else if (password === CLAVE_DEMO_EMULADOR) {
    errores.push(`${VARIABLE_DEMO_PASSWORD} es la contraseña pública del emulador: elige otra.`);
  } else if (password === blindIndex || password === tokens) {
    errores.push(`${VARIABLE_DEMO_PASSWORD} no puede ser igual a un pepper.`);
  }

  if (errores.length > 0 || !projectId || !blindIndex || !tokens || !password) {
    return { ok: false, errores: errores.length > 0 ? errores : ["Configuración incompleta."] };
  }
  return { ok: true, config: { projectId, simular: args.simular, peppers: { blindIndex, tokens }, password } };
}

/** Sealer del seed remoto: `EnvKeyWrapper` con la KEK de App Hosting (versión `env:v1`, ADR-0009). */
export function crearSealerRemoto(env: Readonly<Record<string, string | undefined>>): FieldSealer {
  return crearSealer(new EnvKeyWrapper(env));
}
