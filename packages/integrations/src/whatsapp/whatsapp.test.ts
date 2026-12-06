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
