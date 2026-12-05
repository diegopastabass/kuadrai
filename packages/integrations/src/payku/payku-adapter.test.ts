import { describe, expect, it, vi } from "vitest";
import type { CrearCobroInput } from "@kuadrai/shared";
import { ErrorPago } from "./errores";
import { PaykuAdapter, formatearExpiracionSantiago, parsearMontoPayku, resolverBaseUrlPayku } from "./payku-adapter";

// Token ficticio de test (no es una credencial real).
const TOKEN = "tkpu-test-ficticio";
const ENV = { PAYKU_ENV: "development" };

const ENTRADA: CrearCobroInput = {
  referencia: "KUA-ABC234",
  monto: 18_000,
  asunto: "Taller de torno",
  emailPagador: "pagador@correo.kuadrai.test",
  urlRetorno: "http://localhost:3000/cobros",
  urlNotificacion: "https://app.kuadrai.test/api/webhooks/payku",
};

function respuesta(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
}

function crear(fetchMock: typeof fetch, extra: Partial<ConstructorParameters<typeof PaykuAdapter>[0]> = {}) {
  return new PaykuAdapter({ token: TOKEN, env: ENV, fetch: fetchMock, ...extra });
}

async function errorDe(p: Promise<unknown>): Promise<ErrorPago> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ErrorPago);
  return e as ErrorPago;
}

describe("PaykuAdapter.crearCobro", () => {
  it("hace POST /api/transaction (sin slash final) con Bearer y el body esperado", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "register", id: "trx0a1b2c3", url: "https://des.payku.cl/gateway/trx0a1b2c3" }));
    const r = await crear(f).crearCobro(ENTRADA);
    expect(r).toEqual({ providerId: "trx0a1b2c3", url: "https://des.payku.cl/gateway/trx0a1b2c3" });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://des.payku.cl/api/transaction");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers).not.toHaveProperty("Sign");
    expect(JSON.parse(String(init?.body))).toEqual({
      email: ENTRADA.emailPagador,
      order: "KUA-ABC234",
      subject: "Taller de torno",
      amount: 18_000,
      currency: "CLP",
      payment: 99,
      urlreturn: ENTRADA.urlRetorno,
      urlnotify: ENTRADA.urlNotificacion,
    });
  });

  it("trata `status: failed` con HTTP 200 como error genérico", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "failed", type: "invalid", message_error: "email pagador@correo.kuadrai.test invalido" }));
    const e = await errorDe(crear(f).crearCobro(ENTRADA));
    expect(e.codigo).toBe("rechazado_por_proveedor");
    expect(e.message).not.toContain("pagador@");
    expect(e.message).not.toContain(TOKEN);
  });

  it("rechaza una url de checkout que no es https", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "register", id: "trx1", url: "http://des.payku.cl/gateway/trx1" }));
    expect((await errorDe(crear(f).crearCobro(ENTRADA))).codigo).toBe("respuesta_invalida");
    const g = vi.fn<typeof fetch>(async () => respuesta({ status: "register", id: "trx1", url: "javascript:alert(1)" }));
    expect((await errorDe(crear(g).crearCobro(ENTRADA))).codigo).toBe("respuesta_invalida");
  });

  it("la url de checkout solo puede ser del host de Payku del ambiente", async () => {
    for (const url of ["https://evil.test/trx1", "https://app.payku.cl/g/trx1", "https://des.payku.cl.evil.test/g", "https://user@evil.test/des.payku.cl"]) {
      const f = vi.fn<typeof fetch>(async () => respuesta({ status: "register", id: "trx1", url }));
      expect((await errorDe(crear(f).crearCobro(ENTRADA))).codigo).toBe("respuesta_invalida");
    }
    const prod = vi.fn<typeof fetch>(async () => respuesta({ status: "register", id: "trx1", url: "https://des.payku.cl/g/trx1" }));
    const adapterProd = new PaykuAdapter({ token: TOKEN, env: { PAYKU_ENV: "production", PAYKU_PERMITIR_PRODUCCION: "true" }, fetch: prod });
    expect((await errorDe(adapterProd.crearCobro(ENTRADA))).codigo).toBe("respuesta_invalida");
  });

  it("corta respuestas de más de 64 KB", async () => {
    const grande = JSON.stringify({ status: "register", id: "trx1", url: "https://des.payku.cl/g/trx1", relleno: "x".repeat(70 * 1024) });
    const f = vi.fn<typeof fetch>(async () => new Response(grande, { status: 200 }));
    expect((await errorDe(crear(f).crearCobro(ENTRADA))).codigo).toBe("respuesta_invalida");
    const g = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200, headers: { "Content-Length": String(65 * 1024) } }));
    expect((await errorDe(crear(g).crearCobro(ENTRADA))).codigo).toBe("respuesta_invalida");
  });

  it("rechaza un id de proveedor que podría alterar rutas", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "register", id: "../wallet", url: "https://des.payku.cl/x" }));
    expect((await errorDe(crear(f).crearCobro(ENTRADA))).codigo).toBe("respuesta_invalida");
  });

  it("valida la entrada antes de llamar (monto no entero, referencia inválida)", async () => {
    const f = vi.fn<typeof fetch>();
    expect((await errorDe(crear(f).crearCobro({ ...ENTRADA, monto: 1000.5 }))).codigo).toBe("entrada_invalida");
    expect((await errorDe(crear(f).crearCobro({ ...ENTRADA, referencia: "a/b" }))).codigo).toBe("entrada_invalida");
    expect((await errorDe(crear(f).crearCobro({ ...ENTRADA, urlNotificacion: "http://x.test/n" }))).codigo).toBe("entrada_invalida");
    expect(f).not.toHaveBeenCalled();
  });

  it("formatea `expired` en hora de Santiago y exige al menos 5 minutos", async () => {
    const ahora = Date.UTC(2026, 11, 5, 15, 0, 0); // 12:00 en Santiago (UTC-3 en verano)
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "register", id: "trx2", url: "https://des.payku.cl/g/trx2" }));
    await crear(f, { ahora: () => ahora }).crearCobro({ ...ENTRADA, expiraEn: ahora + 60 * 60_000 });
    expect(JSON.parse(String(f.mock.calls[0]![1]?.body)).expired).toBe("2026-12-05 13:00:00");
    expect((await errorDe(crear(f, { ahora: () => ahora }).crearCobro({ ...ENTRADA, expiraEn: ahora + 60_000 }))).codigo).toBe("entrada_invalida");
  });

  it("corta por timeout con un error genérico", async () => {
    const f = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener("abort", () => rej(init.signal?.reason));
        }),
    );
    const e = await errorDe(crear(f, { timeoutMs: 20 }).crearCobro(ENTRADA));
    expect(e.codigo).toBe("timeout");
  });

  it("errores HTTP y de red son genéricos", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ message: "Unauthorized" }, 401));
    expect((await errorDe(crear(f).crearCobro(ENTRADA))).codigo).toBe("http");
    const g = vi.fn<typeof fetch>(async () => {
      throw new TypeError(`fetch failed Bearer ${TOKEN}`);
    });
    const e = await errorDe(crear(g).crearCobro(ENTRADA));
    expect(e.codigo).toBe("red");
    expect(e.message).not.toContain(TOKEN);
  });
});

describe("PaykuAdapter.consultarCobro", () => {
  const ok = {
    status: "success",
    id: "trx0a1b2c3",
    created_at: "2026-12-05 12:00:00",
    order: "KUA-ABC234",
    email: "pagador@correo.kuadrai.test",
    subject: "Taller",
    amount: "18000",
    payment: { currency: "CLP", media: "webpay" },
  };

  it("hace GET /api/transaction/{id} y convierte amount string a entero", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta(ok));
    const r = await crear(f).consultarCobro("trx0a1b2c3");
    expect(r).toEqual({ providerId: "trx0a1b2c3", estado: "success", referencia: "KUA-ABC234", monto: 18_000, moneda: "CLP" });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://des.payku.cl/api/transaction/trx0a1b2c3");
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
  });

  it.each(["18000.5", "-18000", "1e5", " 18000", "", "abc", "99999999999999999"])("rechaza amount inválido %j", async (amount) => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ ...ok, amount }));
    expect((await errorDe(crear(f).consultarCobro("trx0a1b2c3"))).codigo).toBe("respuesta_invalida");
  });

  it("lee payment.verification_key en el campo opcional", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ ...ok, payment: { currency: "CLP", verification_key: "vk-123" } }));
    expect((await crear(f).consultarCobro("trx0a1b2c3")).verificationKey).toBe("vk-123");
    const g = vi.fn<typeof fetch>(async () => respuesta({ ...ok, payment: { verification_key: 7 } }));
    expect((await errorDe(crear(g).consultarCobro("trx0a1b2c3"))).codigo).toBe("respuesta_invalida");
  });

  it("rechaza moneda distinta de CLP y estados desconocidos", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ ...ok, payment: { currency: "USD" } }));
    expect((await errorDe(crear(f).consultarCobro("trx0a1b2c3"))).codigo).toBe("respuesta_invalida");
    const g = vi.fn<typeof fetch>(async () => respuesta({ ...ok, status: "paid" }));
    expect((await errorDe(crear(g).consultarCobro("trx0a1b2c3"))).codigo).toBe("respuesta_invalida");
  });

  it("`status: failed` con HTTP 200 es error", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "failed", type: "not_found", message_error: "no existe" }));
    expect((await errorDe(crear(f).consultarCobro("trx0a1b2c3"))).codigo).toBe("rechazado_por_proveedor");
  });

  it.each(["../wallet", "trx/../../payout", "trx?x=1", "trx%2F", "", "a".repeat(81)])(
    "es imposible llamar a otro endpoint con el id %j",
    async (id) => {
      const f = vi.fn<typeof fetch>();
      expect((await errorDe(crear(f).consultarCobro(id))).codigo).toBe("id_invalido");
      expect(f).not.toHaveBeenCalled();
    },
  );
});

describe("allowlist de endpoints", () => {
  it("el adapter solo expone crearCobro y consultarCobro (sin pagar, transferir ni anular)", () => {
    const metodos = Object.getOwnPropertyNames(PaykuAdapter.prototype).filter((m) => m !== "constructor");
    expect(metodos.sort()).toEqual(["consultarCobro", "crearCobro"]);
  });

  it("solo toca /api/transaction y /api/transaction/{id}", async () => {
    const urls: string[] = [];
    const f = vi.fn<typeof fetch>(async (url) => {
      urls.push(String(url));
      return String(url).endsWith("/transaction")
        ? respuesta({ status: "register", id: "trx9", url: "https://des.payku.cl/g/trx9" })
        : respuesta({ status: "pending", id: "trx9", order: "KUA-ABC234", amount: "18000" });
    });
    const a = crear(f);
    await a.crearCobro(ENTRADA);
    await a.consultarCobro("trx9");
    for (const u of urls) expect(u).toMatch(/^https:\/\/des\.payku\.cl\/api\/transaction(\/trx9)?$/);
  });
});

describe("configuración", () => {
  it("development usa el sandbox", () => {
    expect(resolverBaseUrlPayku({ PAYKU_ENV: "development" })).toBe("https://des.payku.cl/api");
    expect(resolverBaseUrlPayku({})).toBe("https://des.payku.cl/api");
  });

  it("production está bloqueada sin PAYKU_PERMITIR_PRODUCCION=true", () => {
    expect(() => resolverBaseUrlPayku({ PAYKU_ENV: "production" })).toThrow(ErrorPago);
    expect(() => resolverBaseUrlPayku({ PAYKU_ENV: "production", PAYKU_PERMITIR_PRODUCCION: "1" })).toThrow(ErrorPago);
    expect(() => new PaykuAdapter({ token: TOKEN, env: { PAYKU_ENV: "production" } })).toThrow(/produccion_bloqueada/);
    expect(resolverBaseUrlPayku({ PAYKU_ENV: "production", PAYKU_PERMITIR_PRODUCCION: "true" })).toBe("https://app.payku.cl/api");
  });

  it("ambiente desconocido o token vacío fallan", () => {
    expect(() => resolverBaseUrlPayku({ PAYKU_ENV: "staging" })).toThrow(ErrorPago);
    expect(() => new PaykuAdapter({ token: " ", env: ENV })).toThrow(/configuracion/);
  });

  it("parsearMontoPayku y formatearExpiracionSantiago", () => {
    expect(parsearMontoPayku("18000")).toBe(18_000);
    expect(parsearMontoPayku("18000.00")).toBe(18_000);
    expect(parsearMontoPayku(5000)).toBe(5000);
    expect(() => parsearMontoPayku(10.5)).toThrow(ErrorPago);
    expect(() => parsearMontoPayku("0")).toThrow(ErrorPago);
    expect(formatearExpiracionSantiago(Date.UTC(2026, 6, 1, 4, 5, 6))).toBe("2026-07-01 00:05:06");
  });
});
