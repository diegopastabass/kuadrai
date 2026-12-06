/**
 * Webhook de WhatsApp (T-45): verificación GET, firma válida / inválida /
 * ausente, cuerpo grande, duplicado por wamid y rate limit en dos capas.
 * Firestore en memoria; canal mock REAL (secreto de demo), sellador y peppers
 * del emulador. Sin red. Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { aadPara } from "@kuadrai/crypto";
import {
  construirPayloadEntranteMeta,
  firmarCuerpoWhatsApp,
  PHONE_NUMBER_ID_DEMO,
  SECRETO_DEMO_WHATSAPP,
  VERIFY_TOKEN_DEMO_WHATSAPP,
} from "@kuadrai/integrations/whatsapp";
import { COLLECTIONS } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({
  firestoreAdmin: () => h.fs.db,
  appAdmin: () => ({}),
  authAdmin: () => ({ getUser: async (uid: string) => ({ uid, email: "camila@demo.kuadrai.test" }) }),
}));
vi.mock("@/lib/data/cobros/crear", () => ({ crearCobroInterno: vi.fn() }));

const { GET, POST } = await import("./route");
const { crearLimitador } = await import("@/lib/data/payouts/politica");
const { indiceTelefono } = await import("@/lib/data/whatsapp/telefono");
const { obtenerSealer, pepperBlindIndex } = await import("@/lib/crypto/sealer");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const CAMI = "u-cami";
const TEL = "56900007777";
const URL_BASE = "https://app.kuadrai.test/api/whatsapp/webhook";
const VENTA = "véndele 3 tortas a la Sra. Ana a $12.000 c/u";
const CLAVE_PREVIO = Symbol.for("kuadrai.whatsapp.limitadorWebhook.previo");
const CLAVE_AUTENTICO = Symbol.for("kuadrai.whatsapp.limitadorWebhook.autentico");

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  vi.stubEnv("KUADRAI_PAGOS_DEMO", "");
  vi.stubEnv("KUADRAI_WHATSAPP_REAL", "");
  vi.stubEnv("KUADRAI_DEMO", "");
}

const cuerpoDe = (texto: string, wamid = "wamid.r-1", desde = TEL) =>
  JSON.stringify(construirPayloadEntranteMeta({ phoneNumberId: PHONE_NUMBER_ID_DEMO, desde, wamid, ts: Date.now(), texto }));

function post(cuerpo: string, firma: string | null = firmarCuerpoWhatsApp(SECRETO_DEMO_WHATSAPP, cuerpo), headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(URL_BASE, {
    method: "POST",
    body: cuerpo,
    headers: { "Content-Type": "application/json", ...(firma !== null ? { "X-Hub-Signature-256": firma } : {}), ...headers },
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

const get = (q: Record<string, string>) => new NextRequest(`${URL_BASE}?${new URLSearchParams(q).toString()}`);
const cuenta = (c: string) => Object.keys(h.fs.docs(c)).length;

async function vincular() {
  const indice = indiceTelefono(TEL, pepperBlindIndex());
  const telefonoSealed = await obtenerSealer().seal(`+${TEL}`, aadPara(CAMI, `${COLLECTIONS.waVinculos}/${indice}`));
  h.fs.sembrar(COLLECTIONS.waVinculos, indice, { id: indice, ownerUid: CAMI, creadoEn: T0, actualizadoEn: T0, telefonoIndex: indice, telefonoSealed, estado: "activo", vinculadoEn: T0 });
}

let errores: ReturnType<typeof vi.spyOn>;
beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(async () => {
  entornoEmulador();
  vi.setSystemTime(T0);
  delete (globalThis as Record<symbol, unknown>)[CLAVE_PREVIO];
  delete (globalThis as Record<symbol, unknown>)[CLAVE_AUTENTICO];
  h.fs = crearFirestoreMemoria();
  await vincular();
  errores = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  errores.mockRestore();
  vi.unstubAllEnvs();
});

describe("GET verificación de Meta", () => {
  it("devuelve el challenge solo con modo subscribe y el token correcto", async () => {
    const ok = await GET(get({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN_DEMO_WHATSAPP, "hub.challenge": "1158201444" }));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("1158201444");
    expect((await GET(get({ "hub.mode": "subscribe", "hub.verify_token": "otro", "hub.challenge": "1" }))).status).toBe(403);
    expect((await GET(get({ "hub.mode": "unsubscribe", "hub.verify_token": VERIFY_TOKEN_DEMO_WHATSAPP, "hub.challenge": "1" }))).status).toBe(403);
    expect((await GET(get({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN_DEMO_WHATSAPP, "hub.challenge": "<script>" }))).status).toBe(403);
  });
  it("fuera del emulador y sin la bandera no verifica nada", async () => {
    vi.stubEnv("K_SERVICE", "web");
    expect((await GET(get({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN_DEMO_WHATSAPP, "hub.challenge": "1" }))).status).toBe(403);
  });
});

describe("POST webhook", () => {
  it("firma válida: procesa (entrante + propuesta con botones) y responde 200 genérico", async () => {
    const r = await POST(post(cuerpoDe(VENTA)));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ recibido: true });
    expect(cuenta(COLLECTIONS.waEventos)).toBe(1);
    expect(cuenta(COLLECTIONS.waPropuestas)).toBe(1);
    expect(cuenta(COLLECTIONS.waMensajes)).toBe(2);
  });

  it("firma inválida o ausente: 200 genérico y no escribe nada", async () => {
    const cuerpo = cuerpoDe(VENTA);
    for (const firma of [firmarCuerpoWhatsApp("otro-secreto", cuerpo), null, "sha256=zz", firmarCuerpoWhatsApp(SECRETO_DEMO_WHATSAPP, `${cuerpo} `)]) {
      const r = await POST(post(cuerpo, firma));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ recibido: true });
    }
    expect(h.fs.commits.filter((c) => c.length > 0)).toHaveLength(0);
  });

  it("cuerpo de más de 64 KB: 413 sin procesar (por header y por lectura)", async () => {
    const grande = cuerpoDe("x".repeat(70 * 1024));
    expect((await POST(post(grande, null, { "Content-Length": String(70 * 1024) }))).status).toBe(413);
    expect((await POST(post(grande))).status).toBe(413);
    expect(h.fs.commits.filter((c) => c.length > 0)).toHaveLength(0);
  });

  it("duplicado por wamid: el segundo no hace nada", async () => {
    const cuerpo = cuerpoDe(VENTA, "wamid.dup");
    await POST(post(cuerpo));
    const escrituras = () => h.fs.commits.filter((c) => c.length > 0).length;
    const antes = escrituras();
    const r = await POST(post(cuerpo));
    expect(r.status).toBe(200);
    expect(cuenta(COLLECTIONS.waPropuestas)).toBe(1);
    expect(escrituras()).toBe(antes);
  });

  it("número no vinculado: respuesta genérica (no se guarda) y sin procesar", async () => {
    await POST(post(cuerpoDe(VENTA, "wamid.nv", "56900001111")));
    expect(cuenta(COLLECTIONS.waEventos)).toBe(1);
    expect(cuenta(COLLECTIONS.waPropuestas)).toBe(0);
    expect(cuenta(COLLECTIONS.waMensajes)).toBe(0);
    expect(cuenta(COLLECTIONS.audit)).toBe(0);
  });

  it("rate limit amplio antes de autenticar y acotado después", async () => {
    (globalThis as Record<symbol, unknown>)[CLAVE_PREVIO] = crearLimitador(1);
    expect((await POST(post("{}", null))).status).toBe(200);
    expect((await POST(post("{}", null))).status).toBe(429);

    delete (globalThis as Record<symbol, unknown>)[CLAVE_PREVIO];
    (globalThis as Record<symbol, unknown>)[CLAVE_AUTENTICO] = crearLimitador(1);
    // Sin firma no consume el cupo acotado.
    expect((await POST(post(cuerpoDe("hola", "wamid.a"), null))).status).toBe(200);
    expect((await POST(post(cuerpoDe("hola", "wamid.b")))).status).toBe(200);
    expect((await POST(post(cuerpoDe("hola", "wamid.c")))).status).toBe(429);
    expect(cuenta(COLLECTIONS.waEventos)).toBe(1);
  });

  it("fuera del emulador y sin KUADRAI_WHATSAPP_REAL=1 falla cerrado (200 genérico, nada procesado)", async () => {
    const cuerpo = cuerpoDe(VENTA);
    vi.stubEnv("K_SERVICE", "web");
    const r = await POST(post(cuerpo));
    expect(r.status).toBe(200);
    expect(h.fs.commits.filter((c) => c.length > 0)).toHaveLength(0);
    expect(JSON.stringify(errores.mock.calls)).not.toContain(TEL);
  });
});

describe("T-53: modo demo en la nube (KUADRAI_DEMO=1)", () => {
  /** App Hosting con la bandera de demo: el secreto y el verify token de demo son públicos. */
  function entornoNubeDemo() {
    obtenerSealer(); // sellador de prueba en caché (sin KMS en tests)
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
    vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
    vi.stubEnv("K_SERVICE", "kuadrai-web");
    vi.stubEnv("PAYKU_ENV", "development");
    vi.stubEnv("KUADRAI_DEMO", "1");
    vi.stubEnv("KUADRAI_PEPPER_BLIND_INDEX", "pepper-blind-index-de-test-32-bytes-nube");
    vi.stubEnv("KUADRAI_PEPPER_TOKENS", "pepper-tokens-de-test-de-32-bytes-nube-x");
  }

  it("POST con firma de demo válida, desde un número vinculado: 200 genérico y no procesa nada", async () => {
    entornoNubeDemo();
    await vincular(); // vínculo con el pepper de la nube: si procesara, encontraría al dueño
    const escriturasAntes = h.fs.commits.filter((c) => c.length > 0).length;
    const r = await POST(post(cuerpoDe(VENTA, "wamid.nube-1")));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ recibido: true });
    expect(h.fs.commits.filter((c) => c.length > 0)).toHaveLength(escriturasAntes);
    expect(cuenta(COLLECTIONS.waEventos)).toBe(0);
    expect(cuenta(COLLECTIONS.waPropuestas)).toBe(0);
    expect(cuenta(COLLECTIONS.waMensajes)).toBe(0);
  });

  it("GET con el verify token de demo: 403", async () => {
    entornoNubeDemo();
    expect((await GET(get({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN_DEMO_WHATSAPP, "hub.challenge": "1158201444" }))).status).toBe(403);
  });
});
