import { describe, expect, it, vi } from "vitest";
import type { MessagingChannel } from "@kuadrai/shared";
import {
  CloudApiWhatsAppAdapter,
  construirPayloadEntranteMeta,
  crearAlmacenWhatsAppMock,
  crearMessagingChannel,
  ErrorWhatsApp,
  esCanalMock,
  exigirEntornoTestWhatsApp,
  firmarCuerpoWhatsApp,
  MockWhatsAppAdapter,
  normalizarPayloadMeta,
  PHONE_NUMBER_ID_DEMO,
  SECRETO_DEMO_WHATSAPP,
  verificarFirmaWhatsApp,
  WHATSAPP_GRAPH_ORIGEN,
  type EntornoWhatsApp,
} from "./index";

// Datos 100 % sintéticos. Tokens ficticios (no son credenciales).
const TEL = "56900001234";
const ENV_TEST: EntornoWhatsApp = { WHATSAPP_ENV: "test", WHATSAPP_DESTINATARIOS_PERMITIDOS: TEL };
const OPC = { token: "tok-ficticio", phoneNumberId: "123456789012345", appSecret: "secreto-ficticio", env: ENV_TEST };

const codigo = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof ErrorWhatsApp ? e.codigo : "otro";
  }
  return undefined;
};

describe("firma X-Hub-Signature-256", () => {
  const cuerpo = '{"a":1}';
  it("acepta la firma correcta y rechaza otra, ausente o mal formada", () => {
    const f = firmarCuerpoWhatsApp("s", cuerpo);
    expect(f).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verificarFirmaWhatsApp("s", cuerpo, f)).toBe(true);
    expect(verificarFirmaWhatsApp("otro", cuerpo, f)).toBe(false);
    expect(verificarFirmaWhatsApp("s", `${cuerpo} `, f)).toBe(false);
    expect(verificarFirmaWhatsApp("s", cuerpo, null)).toBe(false);
    expect(verificarFirmaWhatsApp("s", cuerpo, f.slice(7))).toBe(false);
    expect(verificarFirmaWhatsApp("", cuerpo, f)).toBe(false);
  });
});

describe("normalización del payload de Meta", () => {
  const base = { phoneNumberId: PHONE_NUMBER_ID_DEMO, desde: TEL, wamid: "wamid.A", ts: 1_765_000_000_000 };
  it("texto y botón con la forma exacta de Meta", () => {
    const t = normalizarPayloadMeta(construirPayloadEntranteMeta({ ...base, texto: "hola" }), PHONE_NUMBER_ID_DEMO);
    expect(t).toEqual({ ok: true, mensajes: [{ wamid: "wamid.A", desde: TEL, texto: "hola", ts: 1_765_000_000_000 }] });
    const b = normalizarPayloadMeta(construirPayloadEntranteMeta({ ...base, boton: { id: "wa1.c.x", titulo: "Confirmar" } }));
    expect(b).toMatchObject({ ok: true, mensajes: [{ botonId: "wa1.c.x", botonTitulo: "Confirmar" }] });
  });
  it("imagen con caption = adjunto; estados y otros números se ignoran", () => {
    const p = construirPayloadEntranteMeta({ ...base, texto: "x" }) as { entry: Array<{ changes: Array<{ value: Record<string, unknown> }> }> };
    p.entry[0]!.changes[0]!.value.messages = [{ from: TEL, id: "wamid.I", timestamp: "1", type: "image", image: { id: "m", caption: "comprobante" } }];
    p.entry[0]!.changes[0]!.value.statuses = [{ id: "wamid.S", status: "read" }];
    expect(normalizarPayloadMeta(p)).toEqual({ ok: true, mensajes: [{ wamid: "wamid.I", desde: TEL, adjunto: "imagen", texto: "comprobante", ts: 1000 }] });
    expect(normalizarPayloadMeta(p, "999")).toEqual({ ok: true, mensajes: [] });
  });
  it("rechaza objetos que no son de WhatsApp y descarta teléfonos inválidos", () => {
    expect(normalizarPayloadMeta({ object: "page", entry: [] })).toEqual({ ok: false, motivo: "cuerpo_invalido" });
    expect(normalizarPayloadMeta(construirPayloadEntranteMeta({ ...base, desde: "+569", texto: "x" }))).toEqual({ ok: true, mensajes: [] });
  });
});

describe("MockWhatsAppAdapter", () => {
  it("guarda lo saliente en el almacén, idempotente por clave", async () => {
    const almacen = crearAlmacenWhatsAppMock();
    const c = new MockWhatsAppAdapter({ almacen, reloj: () => 5 });
    const a = await c.enviarTexto(TEL, "hola", { idempotencia: "k1" });
    const b = await c.enviarTexto(TEL, "hola", { idempotencia: "k1" });
    expect(a.id).toBe(b.id);
    await c.enviarBotones(TEL, "¿Confirmas?", [{ id: "s", titulo: "Sí" }, { id: "n", titulo: "No" }], { idempotencia: "k2" });
    expect(almacen.mensajes).toHaveLength(2);
    expect(almacen.mensajes[1]).toMatchObject({ destino: TEL, botones: [{ id: "s", titulo: "Sí" }, { id: "n", titulo: "No" }], ts: 5 });
  });
  it("valida destino, texto y botones (máx. 3, ids únicos)", async () => {
    const c = new MockWhatsAppAdapter();
    await expect(c.enviarTexto("+56 9", "x", { idempotencia: "k" })).rejects.toThrow(ErrorWhatsApp);
    await expect(c.enviarTexto(TEL, "", { idempotencia: "k" })).rejects.toThrow(ErrorWhatsApp);
    const b = (id: string) => ({ id, titulo: id });
    await expect(c.enviarBotones(TEL, "x", [b("1"), b("2"), b("3"), b("4")], { idempotencia: "k" })).rejects.toThrow(ErrorWhatsApp);
    await expect(c.enviarBotones(TEL, "x", [b("1"), b("1")], { idempotencia: "k" })).rejects.toThrow(ErrorWhatsApp);
  });
  it("parsearEntrante usa el mismo camino que Meta: firma válida, inválida y ausente", async () => {
    const c = new MockWhatsAppAdapter();
    const cuerpo = JSON.stringify(construirPayloadEntranteMeta({ phoneNumberId: PHONE_NUMBER_ID_DEMO, desde: TEL, wamid: "w1", ts: 0, texto: "hola" }));
    expect(c.firmar(cuerpo)).toBe(firmarCuerpoWhatsApp(SECRETO_DEMO_WHATSAPP, cuerpo));
    expect(await c.parsearEntrante(cuerpo, c.firmar(cuerpo))).toMatchObject({ ok: true, mensajes: [{ wamid: "w1" }] });
    expect(await c.parsearEntrante(cuerpo, firmarCuerpoWhatsApp("otro", cuerpo))).toEqual({ ok: false, motivo: "firma_invalida" });
    expect(await c.parsearEntrante(cuerpo, null)).toEqual({ ok: false, motivo: "firma_ausente" });
    expect(await c.parsearEntrante("no-json", c.firmar("no-json"))).toEqual({ ok: false, motivo: "cuerpo_invalido" });
  });
});

describe("guard del adaptador real (CloudApiWhatsAppAdapter)", () => {
  it("exige WHATSAPP_ENV=test, el origen exacto y una lista cerrada", () => {
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, WHATSAPP_ENV: "production" }, WHATSAPP_GRAPH_ORIGEN))).toBe("fuera_de_entorno_test");
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, WHATSAPP_ENV: undefined }, WHATSAPP_GRAPH_ORIGEN))).toBe("fuera_de_entorno_test");
    for (const url of ["https://graph.facebook.com/v22.0", "https://graph.facebook.com/v23.0/", "http://graph.facebook.com/v23.0", "https://evil.test/v23.0"]) {
      expect(codigo(() => exigirEntornoTestWhatsApp(ENV_TEST, url)), url).toBe("fuera_de_entorno_test");
    }
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, WHATSAPP_DESTINATARIOS_PERMITIDOS: "" }, WHATSAPP_GRAPH_ORIGEN))).toBe("configuracion");
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, WHATSAPP_DESTINATARIOS_PERMITIDOS: "+56900001234" }, WHATSAPP_GRAPH_ORIGEN))).toBe("configuracion");
    expect([...exigirEntornoTestWhatsApp(ENV_TEST, WHATSAPP_GRAPH_ORIGEN)]).toEqual([TEL]);
  });
  it("en la plataforma exige KUADRAI_WHATSAPP_REAL=1", () => {
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, K_SERVICE: "web" }, WHATSAPP_GRAPH_ORIGEN))).toBe("desactivado");
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, FIREBASE_APP_HOSTING: "1", KUADRAI_WHATSAPP_REAL: "true" }, WHATSAPP_GRAPH_ORIGEN))).toBe("desactivado");
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, K_SERVICE: "web", KUADRAI_WHATSAPP_REAL: "1" }, WHATSAPP_GRAPH_ORIGEN))).toBeUndefined();
    // Render (ADR-0010): mismo trato que Cloud Run.
    expect(codigo(() => exigirEntornoTestWhatsApp({ ...ENV_TEST, RENDER: "true" }, WHATSAPP_GRAPH_ORIGEN))).toBe("desactivado");
  });
  it("sin tokens lanza configuracion; con otra URL base lanza antes de mirar tokens", () => {
    expect(codigo(() => new CloudApiWhatsAppAdapter({ ...OPC, token: "" }))).toBe("configuracion");
    expect(codigo(() => new CloudApiWhatsAppAdapter({ ...OPC, appSecret: " " }))).toBe("configuracion");
    expect(codigo(() => new CloudApiWhatsAppAdapter({ ...OPC, phoneNumberId: "abc" }))).toBe("configuracion");
    expect(codigo(() => new CloudApiWhatsAppAdapter({ ...OPC, token: "", baseUrl: "https://evil.test" }))).toBe("fuera_de_entorno_test");
  });
  it("solo envía a la lista cerrada, a la URL exacta y sin seguir redirects", async () => {
    const fetchFalso = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.R" }] }), { status: 200 }));
    const c: MessagingChannel = new CloudApiWhatsAppAdapter({ ...OPC, fetch: fetchFalso as unknown as typeof fetch });
    await expect(c.enviarTexto("56900009999", "hola", { idempotencia: "k" })).rejects.toMatchObject({ codigo: "destino_no_permitido" });
    expect(fetchFalso).not.toHaveBeenCalled();
    expect(await c.enviarTexto(TEL, "hola", { idempotencia: "k" })).toEqual({ id: "wamid.R" });
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${WHATSAPP_GRAPH_ORIGEN}/123456789012345/messages`);
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(String(init.body))).toMatchObject({ messaging_product: "whatsapp", to: TEL, type: "text" });
  });
  it("un error HTTP no filtra el token ni el teléfono en el mensaje", async () => {
    const fetchFalso = vi.fn(async () => new Response(JSON.stringify({ error: { message: `token tok-ficticio ${TEL}` } }), { status: 401 }));
    const c: MessagingChannel = new CloudApiWhatsAppAdapter({ ...OPC, fetch: fetchFalso as unknown as typeof fetch });
    const e = await c.enviarTexto(TEL, "hola", { idempotencia: "k" }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorWhatsApp);
    expect(String((e as Error).message)).not.toContain("tok-ficticio");
    expect(String((e as Error).message)).not.toContain(TEL);
  });
});

describe("fábrica crearMessagingChannel", () => {
  it("con permitirMock devuelve siempre el mock, aunque haya tokens", () => {
    const c = crearMessagingChannel({ ...ENV_TEST, KUADRAI_WHATSAPP_REAL: "1", WHATSAPP_ACCESS_TOKEN: "t", WHATSAPP_APP_SECRET: "s", WHATSAPP_PHONE_NUMBER_ID: "123456" }, { permitirMock: true });
    expect(esCanalMock(c)).toBe(true);
  });
  it("sin la bandera explícita falla cerrado (también en la plataforma)", () => {
    expect(codigo(() => crearMessagingChannel({}))).toBe("desactivado");
    expect(codigo(() => crearMessagingChannel({ ...ENV_TEST, K_SERVICE: "web", WHATSAPP_ACCESS_TOKEN: "t" }))).toBe("desactivado");
    expect(codigo(() => crearMessagingChannel({ ...ENV_TEST, KUADRAI_WHATSAPP_REAL: "true" }))).toBe("desactivado");
  });
  it("con la bandera pero sin tokens lanza configuracion", () => {
    expect(codigo(() => crearMessagingChannel({ ...ENV_TEST, KUADRAI_WHATSAPP_REAL: "1" }))).toBe("configuracion");
  });
});

describe("T-48: payloads de Meta raros y firmas con otra forma", () => {
  const SECRETO = "secreto-ficticio-de-test";
  const PNI = PHONE_NUMBER_ID_DEMO;
  const msj = (extra: Record<string, unknown>) => ({ from: TEL, id: `wamid.${Math.random().toString(36).slice(2)}`, timestamp: "1765000000", ...extra });
  const conMensajes = (messages: unknown, changeExtra: Record<string, unknown> = {}) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "0", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNI }, messages }, ...changeExtra }] }],
  });

  it.each<[string, unknown]>([
    ["entry vacío", { object: "whatsapp_business_account", entry: [] }],
    ["entry con basura", { object: "whatsapp_business_account", entry: [null, 1, "x", { changes: "no" }, { changes: [null, { field: "messages" }] }] }],
    ["sin messages (solo statuses)", { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PNI }, statuses: [{ id: "s" }] } }] }] }],
    ["messages no es arreglo", conMensajes({ 0: msj({ type: "text", text: { body: "hola" } }) })],
    ["field distinto de messages", conMensajes([msj({ type: "text", text: { body: "hola" } })], { field: "account_update" })],
    ["sin metadata (otro número)", { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { messages: [msj({ type: "text", text: { body: "x" } })] } }] }] }],
    ["texto vacío", conMensajes([msj({ type: "text", text: { body: "" } })])],
    ["texto no string", conMensajes([msj({ type: "text", text: { body: 123 } })])],
    ["timestamp numérico", conMensajes([msj({ type: "text", text: { body: "hola" }, timestamp: 1765000000 })])],
    ["timestamp negativo", conMensajes([msj({ type: "text", text: { body: "hola" }, timestamp: "-1" })])],
    ["sin id", conMensajes([{ from: TEL, timestamp: "1", type: "text", text: { body: "hola" } }])],
    ["botón list_reply (no button_reply)", conMensajes([msj({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "wa1.c.x" } } })])],
    ["botón sin id", conMensajes([msj({ type: "interactive", interactive: { type: "button_reply", button_reply: { title: "Confirmar" } } })])],
  ])("%s → ningún mensaje y sin lanzar", (_n, payload) => {
    const r = normalizarPayloadMeta(payload, PNI);
    expect(r.ok ? r.mensajes : []).toEqual([]);
  });

  it("tipos desconocidos (audio, ubicación, sticker, reacción) se conservan sin contenido", () => {
    const r = normalizarPayloadMeta(conMensajes(["audio", "location", "sticker", "reaction", "nuevo_tipo_2027"].map((type) => msj({ type, [type]: { id: "m", body: "secreto" } }))), PNI);
    expect(r.ok && r.mensajes).toHaveLength(5);
    for (const m of r.ok ? r.mensajes : []) expect(Object.keys(m).sort()).toEqual(["desde", "ts", "wamid"]);
  });

  it("varios mensajes en un cuerpo: se normalizan todos, con tope de 20 sumando entradas y cambios", () => {
    const veinticinco = Array.from({ length: 25 }, (_, i) => msj({ id: `wamid.${i}`, type: "text", text: { body: `m${i}` } }));
    const p = conMensajes(veinticinco.slice(0, 15)) as { entry: unknown[] };
    p.entry.push(...(conMensajes(veinticinco.slice(15)) as { entry: unknown[] }).entry);
    const r = normalizarPayloadMeta(p, PNI);
    expect(r.ok && r.mensajes.map((m) => m.wamid)).toEqual(veinticinco.slice(0, 20).map((m) => m.id));
  });

  it("unicode y emojis: la firma se calcula sobre los bytes UTF-8 y el texto llega intacto", () => {
    const texto = "véndele 3 tortas 🎂 a la Sra. Añañuca a $12.000 c/u 👍🏽 — ¿ok?";
    const cuerpo = JSON.stringify(conMensajes([msj({ id: "wamid.U", type: "text", text: { body: texto } })]));
    const firma = firmarCuerpoWhatsApp(SECRETO, cuerpo);
    const canal = new MockWhatsAppAdapter({ secreto: SECRETO });
    return canal.parsearEntrante(cuerpo, firma).then((r) => expect(r).toMatchObject({ ok: true, mensajes: [{ wamid: "wamid.U", texto }] }));
  });

  it("la misma carga con los emojis escapados como \\uXXXX es OTRO cuerpo: la firma no calza", () => {
    const cuerpo = JSON.stringify(conMensajes([msj({ id: "wamid.E", type: "text", text: { body: "🎂" } })]));
    const barra = String.fromCharCode(92);
    const escapado = cuerpo.replace("🎂", `${barra}ud83c${barra}udf82`);
    expect(escapado).not.toBe(cuerpo);
    expect(JSON.parse(escapado)).toEqual(JSON.parse(cuerpo));
    expect(verificarFirmaWhatsApp(SECRETO, escapado, firmarCuerpoWhatsApp(SECRETO, cuerpo))).toBe(false);
  });

  it("firma: mayúsculas y espacios alrededor se aceptan; espacios dentro, doble prefijo, otro algoritmo o largo distinto no", () => {
    const cuerpo = '{"object":"whatsapp_business_account","entry":[]}';
    const f = firmarCuerpoWhatsApp(SECRETO, cuerpo);
    const hex = f.slice(7);
    for (const ok of [f, f.toUpperCase(), `  ${f}\t`, `SHA256=${hex}`, `sha256=${hex.toUpperCase()}`]) expect(verificarFirmaWhatsApp(SECRETO, cuerpo, ok), ok).toBe(true);
    for (const malo of [`sha256= ${hex}`, `sha256=sha256=${hex}`, `sha1=${hex}`, `sha256=${hex}00`, `sha256=${hex.slice(2)}`, `sha256=${hex},sha256=${hex}`, hex, `sha256=${"g".repeat(64)}`]) {
      expect(verificarFirmaWhatsApp(SECRETO, cuerpo, malo), malo).toBe(false);
    }
  });

  it("JSON con claves __proto__ o constructor no contamina objetos ni lanza", () => {
    const cuerpo = `{"object":"whatsapp_business_account","__proto__":{"contaminado":1},"entry":[{"changes":[{"field":"messages","value":{"metadata":{"phone_number_id":"${PNI}"},"messages":[{"from":"${TEL}","id":"wamid.P","timestamp":"1","type":"text","text":{"body":"hola","__proto__":{"x":1}}}]}}]}]}`;
    const r = normalizarPayloadMeta(JSON.parse(cuerpo), PNI);
    expect(r).toMatchObject({ ok: true, mensajes: [{ wamid: "wamid.P", texto: "hola" }] });
    expect(({} as Record<string, unknown>).contaminado).toBeUndefined();
  });
});
