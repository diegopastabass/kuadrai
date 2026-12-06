import "server-only";

/**
 * Lector Firestore de los datos propios del usuario para sugerir la razón
 * social de un RUT (T-41). Busca SOLO por `ownerUid` + `rutIndex` (blind index;
 * nunca el RUT en claro) y devuelve solo nombres, nunca RUT ni otros datos.
 *
 * Fuentes:
 * - `counterparties.nombre` → "contraparte";
 * - `taxDocuments.contraparteNombre` con origen `rcv_archivo` → "documento_rcv"
 *   (el nombre viene del RCV del SII que subió el usuario);
 * - `taxDocuments` emitidos de otro origen (incluye boletas 39/41 y BHE/BTE
 *   emitidas) → "documento_emitido".
 * `receipts` (boletas de honorarios) no guarda nombre ni `rutIndex` de la
 * contraparte, así que no aporta candidatos.
 *
 * Las consultas son de igualdad sobre dos campos: Firestore las resuelve con
 * los índices de un campo (sin índice compuesto).
 */
import { COLLECTIONS } from "@kuadrai/shared";
import type { CandidatoRazonSocial, LectorDatosPropios } from "@kuadrai/integrations/razon-social";
import { firestoreAdmin } from "@/lib/firebase/admin";

const MAX_CONTRAPARTES = 10;
const MAX_DOCUMENTOS = 50;

const instante = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : undefined);
const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

function conInstante(c: Omit<CandidatoRazonSocial, "actualizadoEn">, actualizadoEn: number | undefined): CandidatoRazonSocial {
  return actualizadoEn === undefined ? c : { ...c, actualizadoEn };
}

export function crearLectorFirestore(): LectorDatosPropios {
  return {
    async buscarPorRutIndex(ownerUid, rutIndex) {
      const db = firestoreAdmin();
      const [contrapartes, documentos] = await Promise.all([
        db
          .collection(COLLECTIONS.counterparties)
          .where("ownerUid", "==", ownerUid)
          .where("rutIndex", "==", rutIndex)
          .select("ownerUid", "nombre", "actualizadoEn")
          .limit(MAX_CONTRAPARTES)
          .get(),
        db
          .collection(COLLECTIONS.taxDocuments)
          .where("ownerUid", "==", ownerUid)
          .where("rutIndex", "==", rutIndex)
          .select("ownerUid", "contraparteNombre", "origen", "direccion", "actualizadoEn")
          .limit(MAX_DOCUMENTOS)
          .get(),
      ]);

      const candidatos: CandidatoRazonSocial[] = [];
      for (const d of contrapartes.docs) {
        // Defensa en profundidad: solo documentos del dueño.
        const nombre = texto(d.get("nombre"));
        if (d.get("ownerUid") !== ownerUid || !nombre) continue;
        candidatos.push(conInstante({ nombre, fuente: "contraparte" }, instante(d.get("actualizadoEn"))));
      }
      for (const d of documentos.docs) {
        const nombre = texto(d.get("contraparteNombre"));
        if (d.get("ownerUid") !== ownerUid || !nombre) continue;
        const fuente = d.get("origen") === "rcv_archivo" ? "documento_rcv" : d.get("direccion") === "emitido" ? "documento_emitido" : null;
        if (!fuente) continue;
        candidatos.push(conInstante({ nombre, fuente }, instante(d.get("actualizadoEn"))));
      }
      return candidatos;
    },
  };
}
