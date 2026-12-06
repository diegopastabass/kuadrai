import "server-only";
/**
 * Lecturas del canal WhatsApp para el dueño (T-45). NO verifican la sesión:
 * las llaman las Server Actions de `acciones.ts` con el `uid` de `requerirSesion()`.
 * Descifran en el servidor y devuelven vistas sin el teléfono completo.
 */
import { aadPara } from "@kuadrai/crypto";
import { COLLECTIONS, ContenidoMensajeWaSchema, WaMensajeSchema, WaVinculacionSchema, WaVinculoSchema, type WaVinculo } from "@kuadrai/shared";
import { obtenerSealer } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { digitosDeSellado, enmascararTelefono } from "./telefono";
import { MAX_INTENTOS_CODIGO, type EstadoVinculacionWa, type MensajeWaVista } from "./tipos";

const MAX_LECTURA_MENSAJES = 500;
const MAX_MENSAJES_VISTA = 100;

/** Vínculo activo del uid (uno por persona), o `null`. */
export async function vinculoDe(uid: string): Promise<WaVinculo | null> {
  const snap = await firestoreAdmin().collection(COLLECTIONS.waVinculos).where("ownerUid", "==", uid).limit(1).get();
  const d = snap.docs[0];
  if (!d) return null;
  const r = WaVinculoSchema.safeParse({ ...d.data(), id: d.id });
  return r.success && r.data.ownerUid === uid ? r.data : null;
}

/** Dígitos del número vinculado (descifrados en el servidor). Nunca salen al navegador. */
export async function telefonoVinculado(v: WaVinculo): Promise<string> {
  return digitosDeSellado(await obtenerSealer().open(v.telefonoSealed, aadPara(v.ownerUid, `${COLLECTIONS.waVinculos}/${v.id}`)));
}

export async function estadoVinculacionDe(uid: string, ahora = Date.now()): Promise<EstadoVinculacionWa> {
  const v = await vinculoDe(uid);
  if (v) return { estado: "vinculado", telefonoEnmascarado: enmascararTelefono(await telefonoVinculado(v)), vinculadoEn: v.vinculadoEn };
  const snap = await firestoreAdmin().collection(COLLECTIONS.waVinculaciones).doc(uid).get();
  const p = snap.exists ? WaVinculacionSchema.safeParse({ ...snap.data(), id: snap.id }) : null;
  if (p?.success && p.data.ownerUid === uid && p.data.expiraEn > ahora && p.data.intentos < MAX_INTENTOS_CODIGO) {
    const tel = digitosDeSellado(await obtenerSealer().open(p.data.telefonoSealed, aadPara(uid, `${COLLECTIONS.waVinculaciones}/${uid}`)));
    return { estado: "pendiente", telefonoEnmascarado: enmascararTelefono(tel), expiraEn: p.data.expiraEn, intentosRestantes: MAX_INTENTOS_CODIGO - p.data.intentos };
  }
  return { estado: "sin_vincular" };
}

/** Conversación del uid, más antiguos primero (los últimos 100). Un mensaje que no abre se omite. */
export async function mensajesDe(uid: string): Promise<MensajeWaVista[]> {
  // Solo igualdad (sin índice compuesto); el orden se hace en memoria.
  const snap = await firestoreAdmin().collection(COLLECTIONS.waMensajes).where("ownerUid", "==", uid).limit(MAX_LECTURA_MENSAJES).get();
  const docs = snap.docs
    .map((d) => WaMensajeSchema.safeParse({ ...d.data(), id: d.id }))
    .flatMap((r) => (r.success && r.data.ownerUid === uid ? [r.data] : []))
    // Empate (mismo instante): el entrante va antes que su respuesta.
    .sort((a, b) => a.ts - b.ts || a.creadoEn - b.creadoEn || Number(a.direccion === "saliente") - Number(b.direccion === "saliente") || a.id.localeCompare(b.id))
    .slice(-MAX_MENSAJES_VISTA);
  const sealer = obtenerSealer();
  const vistas: MensajeWaVista[] = [];
  for (const m of docs) {
    let contenido;
    try {
      contenido = ContenidoMensajeWaSchema.parse(JSON.parse(await sealer.open(m.contenidoSealed, aadPara(uid, `${COLLECTIONS.waMensajes}/${m.id}`))));
    } catch {
      continue;
    }
    vistas.push({
      id: m.id,
      direccion: m.direccion,
      ...(contenido.texto ? { texto: contenido.texto } : {}),
      ...(contenido.botones?.length ? { botones: contenido.botones.map((b) => ({ id: b.id, titulo: b.titulo })) } : {}),
      ...(contenido.botonTitulo ? { botonElegido: contenido.botonTitulo } : {}),
      ...(m.adjunto ? { adjunto: m.adjunto } : {}),
      ts: m.ts,
    });
  }
  return vistas;
}
