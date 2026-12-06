import { describe, expect, it, vi } from "vitest";
import {
  ErrorPayout,
  MONTO_MAXIMO_PAYOUT_CLP,
  PaykuPayoutAdapter,
  PayoutIncierto,
  construirCuerpoPayout,
  exigirSandboxPayout,
  type CrearPayoutInput,
  type EntornoPayout,
} from "./payout-adapter";
import { firmarPayku } from "./payout-firma";

// Tokens ficticios de test (no son credenciales reales). Datos 100 % sintéticos.
const PUBLICO = "tkpu-test-ficticio";
const PRIVADO = "tkpr-test-ficticio";
const ENV: EntornoPayout = { PAYKU_ENV: "development" };
const NOMBRE = "Camila Rojas Pérez";
const RUT = "111111111";
const NUM = "123456789";

const ENTRADA: CrearPayoutInput = {
  order: "pp-chg_1",
  monto: 2000,
  email: "pyme@correo.kuadrai.test",
  subject: "Pago honorarios",
  cuenta: { accountbank_name: NOMBRE, accountbank_rut: RUT, accountbank_sbif: "0001", accountbank_type: "2", accountbank_num: NUM },
  urlNotify: "https://app.kuadrai.test/api/payku/payout?t=abc",
};

function respuesta(cuerpo: unknown, status = 200): Response {
  return new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
}

function crear(f: typeof fetch, extra: Partial<ConstructorParameters<typeof PaykuPayoutAdapter>[0]> = {}) {
  return new PaykuPayoutAdapter({ tokenPublico: PUBLICO, tokenPrivado: PRIVADO, env: ENV, fetch: f, ...extra });
}

async function errorDe(p: Promise<unknown>): Promise<ErrorPayout> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ErrorPayout);
  return e as ErrorPayout;
}

function sinDatosPersonales(e: Error) {
  for (const dato of [NOMBRE, RUT, NUM, "pyme@correo"]) expect(e.message).not.toContain(dato);
}

describe("guard de sandbox (falla cerrado)", () => {
  const ok = () => new PaykuPayoutAdapter({ tokenPublico: PUBLICO, tokenPrivado: PRIVADO, env: ENV });

  it("en local con PAYKU_ENV=development y la URL del sandbox se construye", () => {
    expect(ok().nombre).toBe("payku");
  });

  it.each([
    ["PAYKU_ENV ausente", {}],
    ["PAYKU_ENV=production", { PAYKU_ENV: "production" }],
    ["PAYKU_ENV con mayúsculas", { PAYKU_ENV: "Development" }],
  ])("%s → fuera_de_sandbox", (_n, env) => {
    expect(() => new PaykuPayoutAdapter({ tokenPublico: PUBLICO, tokenPrivado: PRIVADO, env })).toThrow(
      expect.objectContaining({ codigo: "fuera_de_sandbox" }),
    );
  });

  it.each(["https://app.payku.cl", "https://des.payku.cl/api", "http://des.payku.cl", "https://des.payku.cl.evil.test", "https://des.payku.cl/"])(
    "URL base %s → fuera_de_sandbox",
    (baseUrl) => {
      expect(() => new PaykuPayoutAdapter({ tokenPublico: PUBLICO, tokenPrivado: PRIVADO, env: ENV, baseUrl })).toThrow(
        expect.objectContaining({ codigo: "fuera_de_sandbox" }),
      );
    },
  );

  it("en plataforma (K_SERVICE) exige KUADRAI_PAYOUT_SANDBOX=1", () => {
    expect(() => exigirSandboxPayout({ ...ENV, K_SERVICE: "web" }, "https://des.payku.cl")).toThrow(expect.objectContaining({ codigo: "fuera_de_sandbox" }));
    expect(() => exigirSandboxPayout({ ...ENV, K_SERVICE: "web", KUADRAI_PAYOUT_SANDBOX: "true" }, "https://des.payku.cl")).toThrow(
      expect.objectContaining({ codigo: "fuera_de_sandbox" }),
    );
    expect(() => exigirSandboxPayout({ ...ENV, FIREBASE_APP_HOSTING: "1" }, "https://des.payku.cl")).toThrow(
      expect.objectContaining({ codigo: "fuera_de_sandbox" }),
    );
    expect(() => exigirSandboxPayout({ ...ENV, K_SERVICE: "web", KUADRAI_PAYOUT_SANDBOX: "1" }, "https://des.payku.cl")).not.toThrow();
    // Render (ADR-0010): misma exigencia que en Cloud Run.
    expect(() => exigirSandboxPayout({ ...ENV, RENDER: "true" }, "https://des.payku.cl")).toThrow(
      expect.objectContaining({ codigo: "fuera_de_sandbox" }),
    );
    expect(() => exigirSandboxPayout({ ...ENV, RENDER: "true", KUADRAI_PAYOUT_SANDBOX: "1" }, "https://des.payku.cl")).not.toThrow();
  });

  it("la bandera no habilita producción", () => {
    expect(() => exigirSandboxPayout({ PAYKU_ENV: "production", K_SERVICE: "web", KUADRAI_PAYOUT_SANDBOX: "1" }, "https://des.payku.cl")).toThrow(
      expect.objectContaining({ codigo: "fuera_de_sandbox" }),
    );
  });

  it("sin alguno de los tokens → configuracion", () => {
    expect(() => new PaykuPayoutAdapter({ tokenPublico: "", tokenPrivado: PRIVADO, env: ENV })).toThrow(expect.objectContaining({ codigo: "configuracion" }));
    expect(() => new PaykuPayoutAdapter({ tokenPublico: PUBLICO, tokenPrivado: " ", env: ENV })).toThrow(expect.objectContaining({ codigo: "configuracion" }));
  });
});

describe("validación de campos", () => {
  const conCuenta = (c: Partial<CrearPayoutInput["cuenta"]>): CrearPayoutInput => ({ ...ENTRADA, cuenta: { ...ENTRADA.cuenta, ...c } });

  it("acepta la entrada válida y arma el cuerpo con CLP", () => {
    expect(construirCuerpoPayout(ENTRADA)).toMatchObject({ currency: "CLP", amount: 2000, order: "pp-chg_1", accountbank_type: "2" });
  });

  it.each<[string, CrearPayoutInput, string]>([
    ["monto decimal", { ...ENTRADA, monto: 1000.5 }, "amount"],
    ["monto cero", { ...ENTRADA, monto: 0 }, "amount"],
    ["monto negativo", { ...ENTRADA, monto: -1000 }, "amount"],
    ["monto sobre el tope", { ...ENTRADA, monto: MONTO_MAXIMO_PAYOUT_CLP + 1 }, "amount"],
    ["order con slash", { ...ENTRADA, order: "pp/../x" }, "order"],
    ["order de 51", { ...ENTRADA, order: "a".repeat(51) }, "order"],
    ["email largo", { ...ENTRADA, email: `${"a".repeat(40)}@correo.kuadrai.test` }, "email"],
    ["email inválido", { ...ENTRADA, email: "no-es-email" }, "email"],
    ["subject vacío", { ...ENTRADA, subject: " " }, "subject"],
    ["subject de 201", { ...ENTRADA, subject: "x".repeat(201) }, "subject"],
    ["nombre de 181", conCuenta({ accountbank_name: "x".repeat(181) }), "accountbank_name"],
    ["nombre con salto de línea", conCuenta({ accountbank_name: "Ana\nRojas" }), "accountbank_name"],
    ["RUT con guion", conCuenta({ accountbank_rut: "11111111-1" }), "accountbank_rut"],
    ["RUT corto", conCuenta({ accountbank_rut: "123456" }), "accountbank_rut"],
    ["RUT largo", conCuenta({ accountbank_rut: "1234567890" }), "accountbank_rut"],
    ["RUT con k minúscula", conCuenta({ accountbank_rut: "1000005k" }), "accountbank_rut"],
    ["RUT con DV malo", conCuenta({ accountbank_rut: "111111112" }), "accountbank_rut"],
    ["sbif de 3", conCuenta({ accountbank_sbif: "001" }), "accountbank_sbif"],
    ["sbif no numérico", conCuenta({ accountbank_sbif: "00A1" }), "accountbank_sbif"],
    ["tipo 4", conCuenta({ accountbank_type: "4" as never }), "accountbank_type"],
    ["número con guion", conCuenta({ accountbank_num: "123-456" }), "accountbank_num"],
    ["BancoEstado con 13 dígitos", conCuenta({ accountbank_sbif: "0012", accountbank_num: "1234567890123" }), "accountbank_num"],
    ["url_notify http público", { ...ENTRADA, urlNotify: "http://app.kuadrai.test/x" }, "url_notify"],
  ])("%s → entrada_invalida(%s) sin el valor", (_n, entrada, campo) => {
    let e: unknown;
    try {
      construirCuerpoPayout(entrada);
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(ErrorPayout);
    expect((e as ErrorPayout).codigo).toBe("entrada_invalida");
    expect((e as ErrorPayout).campo).toBe(campo);
    sinDatosPersonales(e as Error);
  });

  it("RUT con K y BancoEstado de 12 dígitos son válidos", () => {
    expect(() => construirCuerpoPayout(conCuenta({ accountbank_rut: "1000005K", accountbank_sbif: "0012", accountbank_num: "123456789012" }))).not.toThrow();
  });

  it("el adaptador valida antes de llamar a Payku", async () => {
    const f = vi.fn<typeof fetch>();
    await errorDe(crear(f).crearPayout({ ...ENTRADA, monto: 300_001 }));
    expect(f).not.toHaveBeenCalled();
  });
});

describe("crearPayout", () => {
  it("POST /api/wallet/payout con Bearer público, Sign y el cuerpo esperado", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "success", identifier_wallet: "w1", identifier_payout: "po123" }));
    expect(await crear(f).crearPayout(ENTRADA)).toEqual({ identificadorPayout: "po123", identificadorWallet: "w1" });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://des.payku.cl/api/wallet/payout");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${PUBLICO}`);
    const cuerpo = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(cuerpo).toEqual(construirCuerpoPayout(ENTRADA));
    expect(headers.Sign).toBe(firmarPayku(PRIVADO, "/api/wallet/payout", cuerpo));
    expect(JSON.stringify(headers)).not.toContain(PRIVADO);
  });

  it("status failed con HTTP 200 → rechazado_por_proveedor, sin datos en el error", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "failed", message_error: `cuenta ${NUM} de ${NOMBRE} inválida` }));
    const e = await errorDe(crear(f).crearPayout(ENTRADA));
    expect(e).not.toBeInstanceOf(PayoutIncierto);
    expect(e.codigo).toBe("rechazado_por_proveedor");
    sinDatosPersonales(e);
  });

  it("400 Unprocessable Entity → rechazado_por_proveedor", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "failed", type: "Unprocessable Entity", message_error: ["amount"] }, 400));
    expect((await errorDe(crear(f).crearPayout(ENTRADA))).codigo).toBe("rechazado_por_proveedor");
  });

  it("timeout → PayoutIncierto, una sola llamada (no reintenta)", async () => {
    const f = vi.fn<typeof fetch>(async (_u, init) => {
      await new Promise((_r, rechazar) => init?.signal?.addEventListener("abort", () => rechazar(init.signal!.reason)));
      return respuesta({});
    });
    const e = await errorDe(crear(f, { timeoutMs: 20 }).crearPayout(ENTRADA));
    expect(e).toBeInstanceOf(PayoutIncierto);
    expect(e.codigo).toBe("incierto");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("error de red → PayoutIncierto", async () => {
    const f = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await errorDe(crear(f).crearPayout(ENTRADA))).toBeInstanceOf(PayoutIncierto);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["500 sin JSON", respuesta("<html>error</html>", 500)],
    ["200 sin JSON", respuesta("ok", 200)],
    ["success sin identificador", respuesta({ status: "success" })],
    ["identificador con slash", respuesta({ status: "success", identifier_payout: "../x" })],
    ["status desconocido", respuesta({ status: "queued", identifier_payout: "po1" })],
    ["408 aunque diga failed", respuesta({ status: "failed" }, 408)],
    ["409 (¿order repetida?)", respuesta({ status: "failed", message_error: "order" }, 409)],
    ["425", respuesta("too early", 425)],
  ])("%s → PayoutIncierto", async (_n, r) => {
    const f = vi.fn<typeof fetch>(async () => r);
    expect(await errorDe(crear(f).crearPayout(ENTRADA))).toBeInstanceOf(PayoutIncierto);
  });
});

describe("consultarPayout", () => {
  it("GET /api/payoutv3/{id} con Bearer y Sign; devuelve estado, order y monto", async () => {
    const f = vi.fn<typeof fetch>(async () =>
      respuesta({ status: "success", identifier_payout: "po123", order: "pp-chg_1", amount: "2000", update_at: "2026-12-05 12:00:00", origin_wallet: "w1" }),
    );
    expect(await crear(f).consultarPayout("po123")).toEqual({
      identificadorPayout: "po123",
      estado: "success",
      order: "pp-chg_1",
      monto: 2000,
      conMotivoRechazo: false,
    });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://des.payku.cl/api/payoutv3/po123");
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect((init?.headers as Record<string, string>).Sign).toBe(firmarPayku(PRIVADO, "/api/payoutv3/po123"));
  });

  it("no propaga el texto de reason_rejection", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "banking_error", reason_rejection: `cuenta de ${NOMBRE} cerrada` }));
    const r = await crear(f).consultarPayout("po123");
    expect(r).toEqual({ identificadorPayout: "po123", estado: "banking_error", conMotivoRechazo: true });
    expect(JSON.stringify(r)).not.toContain(NOMBRE);
  });

  it("con data: el estado sale de data.status, no del status de arriba", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "ok", data: { status: "banking_error", identifier_payout: "po123" } }));
    expect((await crear(f).consultarPayout("po123")).estado).toBe("banking_error");
  });

  it("status de arriba y data.status contradictorios → respuesta_invalida (falla cerrado)", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "success", data: { status: "processing", identifier_payout: "po123" } }));
    expect((await errorDe(crear(f).consultarPayout("po123"))).codigo).toBe("respuesta_invalida");
  });

  it("data sin status válido no cae al status de arriba", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "success", data: { identifier_payout: "po123" } }));
    expect((await errorDe(crear(f).consultarPayout("po123"))).codigo).toBe("respuesta_invalida");
  });

  it("acepta el recurso anidado en data", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ data: { status: "processing", identifier_payout: "po123" } }));
    expect((await crear(f).consultarPayout("po123")).estado).toBe("processing");
  });

  it.each([
    ["id con slash", "../wallet"],
    ["id vacío", ""],
    ["id con query", "po1?x=1"],
  ])("%s → id_invalido sin llamar", async (_n, id) => {
    const f = vi.fn<typeof fetch>();
    expect((await errorDe(crear(f).consultarPayout(id))).codigo).toBe("id_invalido");
    expect(f).not.toHaveBeenCalled();
  });

  it.each([
    ["status failed con 200", respuesta({ status: "failed" }), "rechazado_por_proveedor"],
    ["estado desconocido", respuesta({ status: "paid" }), "respuesta_invalida"],
    ["identificador distinto", respuesta({ status: "success", identifier_payout: "po999" }), "respuesta_invalida"],
    ["monto decimal", respuesta({ status: "success", amount: "2000.5" }), "respuesta_invalida"],
    ["moneda USD", respuesta({ status: "success", currency: "USD" }), "respuesta_invalida"],
    ["404", respuesta({ message: "not found" }, 404), "no_encontrado"],
    ["500", respuesta("x", 500), "http"],
  ])("%s → %s", async (_n, r, codigo) => {
    const f = vi.fn<typeof fetch>(async () => r);
    expect((await errorDe(crear(f).consultarPayout("po123"))).codigo).toBe(codigo);
  });

  it("timeout → PayoutIncierto", async () => {
    const f = vi.fn<typeof fetch>(async (_u, init) => {
      await new Promise((_r, rechazar) => init?.signal?.addEventListener("abort", () => rechazar(init.signal!.reason)));
      return respuesta({});
    });
    expect(await errorDe(crear(f, { timeoutMs: 20 }).consultarPayout("po123"))).toBeInstanceOf(PayoutIncierto);
  });
});

describe("T-48: respuestas raras de Payku", () => {
  // Un 4xx que igual dice `status: success` con identificador es contradictorio: la
  // plata pudo salir. Tratarlo como rechazo dejaría el payout `fallido`, volvería el
  // link de Payku y la pyme podría pagar dos veces. Debe quedar incierto.
  it.each([400, 401, 403, 422, 429])("HTTP %i con status success e identificador → PayoutIncierto (nunca rechazo)", async (http) => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "success", identifier_payout: "po123" }, http));
    const e = await errorDe(crear(f).crearPayout(ENTRADA));
    expect(e).toBeInstanceOf(PayoutIncierto);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("un 4xx sin señales de éxito sigue siendo rechazo (no salió plata)", async () => {
    for (const cuerpo of [{ status: "failed" }, { message: "Unauthorized" }, "<html>403</html>", '{"status":"succ']) {
      const f = vi.fn<typeof fetch>(async () => respuesta(cuerpo, 403));
      const e = await errorDe(crear(f).crearPayout(ENTRADA));
      expect(e).not.toBeInstanceOf(PayoutIncierto);
      expect(e.codigo).toBe("rechazado_por_proveedor");
    }
  });

  it.each([
    ["JSON truncado con 200", '{"status":"success","identifier_payout":"po1'],
    ["cuerpo vacío con 200", ""],
    ["arreglo", JSON.stringify([{ status: "success", identifier_payout: "po1" }])],
    ["identificador objeto", JSON.stringify({ status: "success", identifier_payout: { id: "po1" } })],
    ["identificador decimal", JSON.stringify({ status: "success", identifier_payout: 12.5 })],
  ])("crear: %s → PayoutIncierto", async (_n, cuerpo) => {
    const f = vi.fn<typeof fetch>(async () => respuesta(cuerpo, 200));
    expect(await errorDe(crear(f).crearPayout(ENTRADA))).toBeInstanceOf(PayoutIncierto);
  });

  it.each([
    ["JSON truncado", '{"status":"success","identifier_payout":"po123"', "respuesta_invalida"],
    ["sin status", JSON.stringify({ identifier_payout: "po123" }), "respuesta_invalida"],
    ["status en mayúsculas", JSON.stringify({ status: "SUCCESS", identifier_payout: "po123" }), "respuesta_invalida"],
    ["amount con separador de miles", JSON.stringify({ status: "success", amount: "2.000" }), "respuesta_invalida"],
    ["amount negativo", JSON.stringify({ status: "success", amount: -2000 }), "respuesta_invalida"],
    ["amount cero", JSON.stringify({ status: "success", amount: 0 }), "respuesta_invalida"],
    ["amount NaN como texto", JSON.stringify({ status: "success", amount: "NaN" }), "respuesta_invalida"],
    ["amount enorme", JSON.stringify({ status: "success", amount: 2 ** 60 }), "respuesta_invalida"],
    ["amount con exponente", JSON.stringify({ status: "success", amount: "2e3" }), "respuesta_invalida"],
    ["order objeto", JSON.stringify({ status: "success", order: { id: "pp-chg_1" } }), "respuesta_invalida"],
    ["moneda vacía", JSON.stringify({ status: "success", currency: "" }), "respuesta_invalida"],
  ])("consultar: %s → %s (nunca success)", async (_n, cuerpo, codigo) => {
    const f = vi.fn<typeof fetch>(async () => respuesta(cuerpo, 200));
    expect((await errorDe(crear(f).consultarPayout("po123"))).codigo).toBe(codigo);
  });

  it("consultar: amount como texto entero se lee como entero CLP", async () => {
    const f = vi.fn<typeof fetch>(async () => respuesta({ status: "processing", amount: "2000", currency: "clp", order: 77 }));
    expect(await crear(f).consultarPayout("po123")).toMatchObject({ estado: "processing", monto: 2000, order: "77" });
  });
});
