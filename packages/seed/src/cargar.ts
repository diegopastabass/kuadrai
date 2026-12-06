import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import { CLAVE_DEMO_EMULADOR, DOMINIO_DEMO } from "./credenciales-demo";
import { conteosPorColeccion, type Seed, type SeedUsuario } from "./tipos";

/** Límite de operaciones por batch de Firestore. */
const MAX_OPS_BATCH = 500;

export interface DestinoCarga {
  auth: Auth;
  firestore: Firestore;
}

export interface ResultadoCarga {
  usuarios: { creados: number; actualizados: number };
  documentos: Record<string, number>;
}

/** Firestore rechaza `undefined`: lo quitamos (los esquemas ya validaron el resto). */
export function sinUndefined(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(sinUndefined);
  if (valor !== null && typeof valor === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor)) if (v !== undefined) out[k] = sinUndefined(v);
    return out;
  }
  return valor;
}

function esUsuarioNoEncontrado(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === "auth/user-not-found";
}

async function upsertUsuario(auth: Auth, u: SeedUsuario): Promise<"creado" | "actualizado"> {
  const datos = { email: u.email, password: CLAVE_DEMO_EMULADOR, displayName: u.nombreVisible, emailVerified: true };
  let resultado: "creado" | "actualizado";
  try {
    await auth.getUser(u.uid);
    await auth.updateUser(u.uid, datos);
    resultado = "actualizado";
  } catch (e) {
    if (!esUsuarioNoEncontrado(e)) throw e;
    await auth.createUser({ uid: u.uid, ...datos });
    resultado = "creado";
  }
  await auth.setCustomUserClaims(u.uid, { roles: u.roles });
  return resultado;
}

/**
 * Carga el seed en los emuladores: usuarios de Auth (con custom claims de rol) y
 * documentos de Firestore en batches. Idempotente: `set` por id sobrescribe el
 * mismo documento en cada corrida.
 */
export async function cargarSeed(seed: Seed, destino: DestinoCarga): Promise<ResultadoCarga> {
  let creados = 0;
  let actualizados = 0;
  for (const u of seed.usuarios) {
    if ((await upsertUsuario(destino.auth, u)) === "creado") creados++;
    else actualizados++;
  }

  for (let i = 0; i < seed.documentos.length; i += MAX_OPS_BATCH) {
    const batch = destino.firestore.batch();
    for (const d of seed.documentos.slice(i, i + MAX_OPS_BATCH)) {
      batch.set(destino.firestore.collection(d.coleccion).doc(d.id), sinUndefined(d.data) as Record<string, unknown>);
    }
    await batch.commit();
  }

  return { usuarios: { creados, actualizados }, documentos: conteosPorColeccion(seed) };
}

// ============================================================================ Seed remoto (T-51)

/** Lecturas por `getAll` en la verificación previa. */
const MAX_LECTURAS = 100;

export interface OpcionesCargaRemota {
  /** Contraseña de los usuarios de demo (KUADRAI_DEMO_PASSWORD). Nunca se imprime ni se loguea. */
  password: string;
  /** Solo verifica y cuenta lo que escribiría. */
  simular: boolean;
}

export interface ResultadoCargaRemota {
  simulado: boolean;
  usuarios: { creados: number; actualizados: number };
  documentos: { nuevos: number; sobrescritos: number; porColeccion: Record<string, number> };
}

/** Aborto del seed remoto: lista de conflictos con rutas del seed (ids sintéticos), sin datos. */
export class ConflictoSeedRemotoError extends Error {
  constructor(readonly conflictos: string[]) {
    super(`Seed remoto abortado: ${conflictos.length} conflicto(s) con datos que no son del seed. No se escribió nada.`);
    this.name = "ConflictoSeedRemotoError";
  }
}

const PREFIJO_UID_SEED = "seed-";

function esDelDominioDemo(email: string): boolean {
  return email.toLowerCase().endsWith(`@${DOMINIO_DEMO}`);
}

/** Dueño de un documento existente: `ownerUid`, o `uid` en `users/{uid}`. */
function duenoExistente(coleccion: string, data: Record<string, unknown> | undefined): unknown {
  if (!data) return undefined;
  if (data.ownerUid !== undefined) return data.ownerUid;
  return coleccion === "users" ? data.uid : undefined;
}

/**
 * Verifica (solo lecturas) que el seed no pise datos reales:
 * - Cada usuario del seed tiene uid `seed-*` y email `@demo.kuadrai.test`. Si el uid ya existe en
 *   Auth debe tener el claim `demo: true` y el mismo email; si no existe, ningún otro usuario
 *   puede tener ese email.
 * - Cada documento pertenece a un usuario del seed; si ya existe, con el mismo dueño.
 */
async function verificarDestinoRemoto(
  seed: Seed,
  destino: DestinoCarga,
): Promise<{ conflictos: string[]; usuariosExistentes: Set<string>; docsExistentes: number }> {
  const conflictos: string[] = [];
  const usuariosExistentes = new Set<string>();
  const uidsSeed = new Set(seed.usuarios.map((u) => u.uid));

  for (const u of seed.usuarios) {
    if (!u.uid.startsWith(PREFIJO_UID_SEED) || !esDelDominioDemo(u.email)) {
      conflictos.push(`usuario ${u.uid}: no es un usuario de demo (uid seed-* y email del dominio de demo)`);
      continue;
    }
    try {
      const existente = await destino.auth.getUser(u.uid);
      if (existente.customClaims?.demo !== true) {
        conflictos.push(`usuario ${u.uid}: ya existe en Auth sin la marca demo`);
      } else if ((existente.email ?? "").toLowerCase() !== u.email.toLowerCase()) {
        conflictos.push(`usuario ${u.uid}: ya existe en Auth con otro email`);
      } else {
        usuariosExistentes.add(u.uid);
      }
      continue;
    } catch (e) {
      if (!esUsuarioNoEncontrado(e)) throw e;
    }
    try {
      await destino.auth.getUserByEmail(u.email);
      conflictos.push(`usuario ${u.uid}: su email ya lo usa otra cuenta de Auth`);
    } catch (e) {
      if (!esUsuarioNoEncontrado(e)) throw e;
    }
  }

  let docsExistentes = 0;
  for (const d of seed.documentos) {
    if (!uidsSeed.has(d.ownerUid)) conflictos.push(`${d.coleccion}/${d.id}: el dueño no es un usuario del seed`);
  }
  for (let i = 0; i < seed.documentos.length; i += MAX_LECTURAS) {
    const tramo = seed.documentos.slice(i, i + MAX_LECTURAS);
    const snaps = await destino.firestore.getAll(...tramo.map((d) => destino.firestore.collection(d.coleccion).doc(d.id)));
    snaps.forEach((snap, j) => {
      if (!snap.exists) return;
      const d = tramo[j]!;
      docsExistentes++;
      if (duenoExistente(d.coleccion, snap.data()) !== d.ownerUid) {
        conflictos.push(`${d.coleccion}/${d.id}: ya existe con otro dueño`);
      }
    });
  }
  return { conflictos, usuariosExistentes, docsExistentes };
}

/**
 * Carga el seed en un proyecto REAL (T-51). Primero verifica todo (solo lecturas) y aborta
 * sin escribir nada si algún documento o usuario no es del seed. Luego escribe los mismos
 * ids deterministas que el seed de emuladores (idempotente) y deja a los usuarios con la
 * contraseña inyectada y el custom claim `{ roles, demo: true }`.
 * Riesgo aceptado: entre la verificación y la escritura no hay transacción (TOCTOU); el CLI
 * lo corre una persona a mano.
 */
export async function cargarSeedRemoto(
  seed: Seed,
  destino: DestinoCarga,
  opciones: OpcionesCargaRemota,
): Promise<ResultadoCargaRemota> {
  const { conflictos, usuariosExistentes, docsExistentes } = await verificarDestinoRemoto(seed, destino);
  if (conflictos.length > 0) throw new ConflictoSeedRemotoError(conflictos);

  const resultado: ResultadoCargaRemota = {
    simulado: opciones.simular,
    usuarios: { creados: seed.usuarios.length - usuariosExistentes.size, actualizados: usuariosExistentes.size },
    documentos: {
      nuevos: seed.documentos.length - docsExistentes,
      sobrescritos: docsExistentes,
      porColeccion: conteosPorColeccion(seed),
    },
  };
  if (opciones.simular) return resultado;

  for (const u of seed.usuarios) {
    const datos = { email: u.email, password: opciones.password, displayName: u.nombreVisible, emailVerified: true };
    if (usuariosExistentes.has(u.uid)) await destino.auth.updateUser(u.uid, datos);
    else await destino.auth.createUser({ uid: u.uid, ...datos });
    await destino.auth.setCustomUserClaims(u.uid, { roles: u.roles, demo: true });
  }

  for (let i = 0; i < seed.documentos.length; i += MAX_OPS_BATCH) {
    const batch = destino.firestore.batch();
    for (const d of seed.documentos.slice(i, i + MAX_OPS_BATCH)) {
      batch.set(destino.firestore.collection(d.coleccion).doc(d.id), sinUndefined(d.data) as Record<string, unknown>);
    }
    await batch.commit();
  }
  return resultado;
}
