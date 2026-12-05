import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import { CLAVE_DEMO_EMULADOR } from "./credenciales-demo";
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
