import "server-only";

/**
 * Límites de frecuencia de las confirmaciones, en `rateLimits` (solo Admin SDK),
 * con la ventana fija pura de documentos y escritura con `merge` de SOLO su campo.
 *
 * - Freelancer: `rateLimits/{uid}.enviarConfirmacion`, 20 links por hora.
 * - Página pública (sin cuenta): dos contadores acotados, sin la IP ni el token en claro:
 *   `rateLimits/pub-ip-<HMAC(ip)>` y `rateLimits/pub-tk-<HMAC(token)>`. Cada doc lleva
 *   `caducaEn` (Date) para una política de TTL de Firestore que los borre solos.
 *
 * Un intento sobre el límite no escribe nada (no alarga la ventana).
 */
import { COLLECTIONS } from "@kuadrai/shared";
import { evaluarLimite, type ReglaLimite, type ResultadoLimite } from "../documentos/limite";
import { firestoreAdmin } from "../../firebase/admin";

export const LIMITE_ENVIAR: ReglaLimite = { max: 20, ventanaMs: 3_600_000 };
export const CAMPO_ENVIAR = "enviarConfirmacion";

/** Vistas de la página por IP: 60 cada 10 minutos. */
export const LIMITE_VER_IP: ReglaLimite = { max: 60, ventanaMs: 600_000 };
/** Decisiones por IP: 10 cada 10 minutos. */
export const LIMITE_DECIDIR_IP: ReglaLimite = { max: 10, ventanaMs: 600_000 };
/** Intentos de decidir un mismo link: 5 por hora (un link solo se usa una vez). */
export const LIMITE_DECIDIR_TOKEN: ReglaLimite = { max: 5, ventanaMs: 3_600_000 };

export async function consumirLimiteEnvio(uid: string, ahora: number = Date.now()): Promise<ResultadoLimite> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.exists ? snap.get(CAMPO_ENVIAR) : undefined, ahora, LIMITE_ENVIAR);
    if (r.permitido) tx.set(ref, { [CAMPO_ENVIAR]: r.siguiente }, { merge: true });
    return r;
  });
}

export interface ContadorPublico {
  /** Id del doc en `rateLimits` (ya derivado con HMAC, sin datos en claro). */
  docId: string;
  campo: string;
  regla: ReglaLimite;
}

/**
 * Consume todos los contadores en UNA transacción: o pasan todos, o no se
 * escribe ninguno. Devuelve el resultado más restrictivo.
 */
export async function consumirLimitesPublicos(contadores: readonly ContadorPublico[], ahora: number = Date.now()): Promise<ResultadoLimite> {
  const db = firestoreAdmin();
  const col = db.collection(COLLECTIONS.rateLimits);
  return db.runTransaction(async (tx) => {
    const snaps = await Promise.all(contadores.map((c) => tx.get(col.doc(c.docId))));
    const resultados = contadores.map((c, i) => evaluarLimite(snaps[i]!.exists ? snaps[i]!.get(c.campo) : undefined, ahora, c.regla));
    const bloqueado = resultados.filter((r) => !r.permitido).sort((a, b) => b.reintentarEnMs - a.reintentarEnMs)[0];
    if (bloqueado) return bloqueado;
    contadores.forEach((c, i) => {
      const caducaEn = new Date(ahora + c.regla.ventanaMs);
      tx.set(col.doc(c.docId), { [c.campo]: resultados[i]!.siguiente, caducaEn }, { merge: true });
    });
    return resultados[0] ?? { permitido: true, siguiente: { ventanaInicio: ahora, n: 0 }, reintentarEnMs: 0 };
  });
}
