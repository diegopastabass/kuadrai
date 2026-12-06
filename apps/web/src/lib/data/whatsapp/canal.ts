import "server-only";
/**
 * Canal WhatsApp del servidor (T-45). SOLO MOCK por ahora.
 *
 * - En el emulador (`pagosDemoPermitidos`) la fábrica devuelve SIEMPRE el
 *   `MockWhatsAppAdapter`, con un almacén que escribe lo saliente en
 *   `waMensajes` (solo servidor, contenido sellado).
 * - Fuera del emulador, sin `KUADRAI_WHATSAPP_REAL=1` la fábrica falla cerrado
 *   (`ErrorWhatsApp("desactivado")`). Los tokens de Meta solo se leen aquí.
 */
import { aadPara } from "@kuadrai/crypto";
import {
  crearMessagingChannel,
  esCanalMock,
  VERIFY_TOKEN_DEMO_WHATSAPP,
  type AlmacenWhatsAppMock,
  type MockWhatsAppAdapter,
} from "@kuadrai/integrations/whatsapp";
import { COLLECTIONS, WaMensajeSchema, WaVinculacionSchema, type ContenidoMensajeWa, type MessagingChannel } from "@kuadrai/shared";
import { obtenerSealer, pepperBlindIndex } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { pagosDemoPermitidos } from "../cobros/politica";
import { indiceTelefono } from "./telefono";

/** ¿Se permite el canal simulado? Misma condición que los pagos demo: solo emulador. */
export function whatsappDemoPermitido(): boolean {
  return pagosDemoPermitidos(process.env);
}

export interface MensajeAGuardar {
  id: string;
  ownerUid: string;
  direccion: "entrante" | "saliente";
  contenido: ContenidoMensajeWa;
  adjunto?: "imagen" | "documento";
  ts: number;
}

/** Escribe un mensaje de la conversación con el contenido sellado. Idempotente por id. */
export async function guardarMensajeConversacion(m: MensajeAGuardar): Promise<void> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.waMensajes).doc(m.id);
  if ((await ref.get()).exists) return;
  const contenidoSealed = await obtenerSealer().seal(JSON.stringify(m.contenido), aadPara(m.ownerUid, `${COLLECTIONS.waMensajes}/${m.id}`));
  const ahora = Date.now();
  const doc = WaMensajeSchema.parse({
    id: m.id,
    ownerUid: m.ownerUid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    direccion: m.direccion,
    contenidoSealed,
    ...(m.adjunto ? { adjunto: m.adjunto } : {}),
    ts: m.ts,
  });
  await db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return;
    tx.create(ref, doc);
  });
}

/**
 * Dueño de un número: vínculo activo o, SOLO en la demo (`whatsappDemoPermitido`),
 * la vinculación pendiente vigente más reciente, para que el código se vea en el
 * chat simulado. Con el canal real una vinculación pendiente nunca da dueño.
 */
export async function duenoDeTelefono(digitos: string, ahora = Date.now()): Promise<string | null> {
  const db = firestoreAdmin();
  const indice = indiceTelefono(digitos, pepperBlindIndex());
  const vinculo = await db.collection(COLLECTIONS.waVinculos).doc(indice).get();
  const dueno = vinculo.get("ownerUid");
  if (vinculo.exists && typeof dueno === "string") return dueno;
  if (!whatsappDemoPermitido()) return null;
  // Puede haber varias pendientes por número: el código recién enviado es de la más nueva.
  const pendientes = await db.collection(COLLECTIONS.waVinculaciones).where("telefonoIndex", "==", indice).limit(MAX_PENDIENTES_LEIDAS).get();
  let elegido: { uid: string; creadoEn: number } | null = null;
  for (const d of pendientes.docs) {
    const p = WaVinculacionSchema.safeParse({ ...d.data(), id: d.id });
    if (!p.success || p.data.telefonoIndex !== indice || p.data.expiraEn <= ahora) continue;
    if (!elegido || p.data.creadoEn >= elegido.creadoEn) elegido = { uid: p.data.ownerUid, creadoEn: p.data.creadoEn };
  }
  return elegido?.uid ?? null;
}

const MAX_PENDIENTES_LEIDAS = 50;

/**
 * Almacén del mock en Firestore: lo saliente queda en la conversación del dueño
 * del número. A un número sin dueño (no vinculado) no se guarda nada.
 */
export const almacenFirestore: AlmacenWhatsAppMock = {
  async guardar(m) {
    const dueno = await duenoDeTelefono(m.destino);
    if (!dueno) return;
    await guardarMensajeConversacion({
      id: m.id,
      ownerUid: dueno,
      direccion: "saliente",
      contenido: { texto: m.texto, ...(m.botones ? { botones: m.botones } : {}) },
      ts: m.ts,
    });
  },
};

/** Canal activo. Lanza (`ErrorWhatsApp`) si no hay mock permitido ni adaptador real habilitado. */
export function obtenerCanal(): MessagingChannel {
  return crearMessagingChannel(
    {
      KUADRAI_WHATSAPP_REAL: process.env.KUADRAI_WHATSAPP_REAL,
      WHATSAPP_ENV: process.env.WHATSAPP_ENV,
      WHATSAPP_DESTINATARIOS_PERMITIDOS: process.env.WHATSAPP_DESTINATARIOS_PERMITIDOS,
      WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
      WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
      WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
      K_SERVICE: process.env.K_SERVICE,
      FIREBASE_APP_HOSTING: process.env.FIREBASE_APP_HOSTING,
    },
    { permitirMock: whatsappDemoPermitido(), almacenMock: almacenFirestore },
  );
}

/** El mock si es el canal activo (simulador); `null` en cualquier otro caso. */
export function canalMock(): MockWhatsAppAdapter | null {
  if (!whatsappDemoPermitido()) return null;
  const c = obtenerCanal();
  return esCanalMock(c) ? c : null;
}

/**
 * `hub.verify_token` esperado: el de demo en el emulador; si no,
 * `WHATSAPP_VERIFY_TOKEN` (≥ 16 caracteres). `null` = no se verifica nada.
 */
export function verifyTokenEsperado(): string | null {
  if (whatsappDemoPermitido()) return VERIFY_TOKEN_DEMO_WHATSAPP;
  if (process.env.KUADRAI_WHATSAPP_REAL !== "1") return null;
  const v = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  return v && v.length >= 16 && v !== VERIFY_TOKEN_DEMO_WHATSAPP ? v : null;
}
