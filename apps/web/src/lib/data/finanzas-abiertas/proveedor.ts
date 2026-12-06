import "server-only";
import { COLLECTIONS, ConsentSchema } from "@kuadrai/shared";
import {
  crearOpenFinanceProvider,
  type ConsentimientoVerificado,
  type MockOpenFinanceAdapter,
  type VerificadorConsentimiento,
} from "@kuadrai/integrations/open-finance";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { ConsentIdSchema } from "./catalogo";

/**
 * Verificador atado a un usuario: lee el consentimiento desde Firestore (fuente
 * de verdad) y lo da por inexistente si no es de `uid` o no es de finanzas abiertas.
 */
function verificadorPara(uid: string): VerificadorConsentimiento {
  return async (consentId: string): Promise<ConsentimientoVerificado | null> => {
    const id = ConsentIdSchema.safeParse(consentId);
    if (!id.success) return null;
    const snap = await firestoreAdmin().collection(COLLECTIONS.consents).doc(id.data).get();
    if (!snap.exists) return null;
    const c = ConsentSchema.safeParse(snap.data());
    if (!c.success || c.data.ownerUid !== uid || c.data.tipo !== "open_finance") return null;
    return { estado: c.data.estado, vigenteHasta: c.data.vigenteHasta, alcances: c.data.datos };
  };
}

/** Proveedor de finanzas abiertas para un usuario. El mock no guarda estado: crear uno por llamada es barato. */
export function proveedorFinanzasAbiertas(uid: string): MockOpenFinanceAdapter {
  return crearOpenFinanceProvider(process.env, { verificarConsentimiento: verificadorPara(uid) });
}

/**
 * Proveedor para el único acceso de un consentimiento de un solo uso que ESTA
 * solicitud ya consumió en una transacción (en Firestore ya figura `expirado`).
 * Solo sirve para ese `consentId` y con lo que se validó dentro de la transacción.
 */
export function proveedorAccesoConsumido(consentId: string, validado: ConsentimientoVerificado): MockOpenFinanceAdapter {
  return crearOpenFinanceProvider(process.env, {
    verificarConsentimiento: (id) => (id === consentId ? validado : null),
  });
}
