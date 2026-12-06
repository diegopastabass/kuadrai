import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { firmaNotificacion } from "../../../../lib/data/cobros/politica";

const PEPPER = "pepper-de-test-de-al-menos-32-bytes-xx";

const procesar = vi.fn<(...args: unknown[]) => Promise<{ tipo: string }>>(async () => ({ tipo: "procesado" }));

vi.mock("../../../../lib/crypto/sealer", () => ({ pepperTokens: () => PEPPER }));
vi.mock("../../../../lib/data/cobros/proveedor", () => ({ obtenerProveedor: () => ({ nombre: "payku" }) }));
vi.mock("../../../../lib/data/cobros/repositorio", () => ({ depsConciliacionFirestore: () => ({ proveedor: "payku" }) }));
vi.mock("../../../../lib/data/cobros/conciliacion", () => ({ procesarNotificacionPayku: (...a: unknown[]) => procesar(...a) }));

const { POST } = await import("./route");

const COBRO = "chg_ABC123";
const FIRMA = firmaNotificacion(PEPPER, COBRO);
const CUERPO_PII = JSON.stringify({ transaction_id: "trx1", order: "KUA-ABC234", status: "success", email: "pagador@correo.kuadrai.test" });

function pedir(opciones: { c?: string; t?: string; body?: BodyInit; headers?: Record<string, string> } = {}): NextRequest {
  const q = new URLSearchParams();
  if (opciones.c !== undefined) q.set("c", opciones.c);
  if (opciones.t !== undefined) q.set("t", opciones.t);
  return new NextRequest(`https://app.kuadrai.test/api/webhooks/payku?${q.toString()}`, {
    method: "POST",
    body: opciones.body ?? CUERPO_PII,
    headers: { "Content-Type": "application/json", ...opciones.headers },
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

async function leer(r: Response) {
  return { status: r.status, cuerpo: await r.text() };
}

describe("POST /api/webhooks/payku", () => {
  beforeEach(() => procesar.mockClear());
  afterEach(() => vi.restoreAllMocks());

  it("con firma válida procesa por el cobroId de la URL y pasa solo verification_key", async () => {
    const r = await POST(pedir({ c: COBRO, t: FIRMA, body: JSON.stringify({ transaction_id: "trxOTRO", verification_key: "vk-1", status: "success" }) }));
    expect(r.status).toBe(200);
    expect(procesar).toHaveBeenCalledTimes(1);
    expect(procesar.mock.calls[0]![0]).toEqual({ cobroId: COBRO, verificationKey: "vk-1" });
  });

  it("acepta form-urlencoded", async () => {
    const r = await POST(
      pedir({ c: COBRO, t: FIRMA, body: "transaction_id=trx1&verification_key=vk-2", headers: { "Content-Type": "application/x-www-form-urlencoded" } }),
    );
    expect(r.status).toBe(200);
    expect(procesar.mock.calls[0]![0]).toEqual({ cobroId: COBRO, verificationKey: "vk-2" });
  });

  it("firma mala, ausente o cobro inexistente: el mismo 200 genérico, sin procesar nada", async () => {
    const valido = await leer(await POST(pedir({ c: COBRO, t: FIRMA })));
    const casos = [
      pedir({ c: COBRO, t: "0".repeat(64) }),
      pedir({ c: COBRO }),
      pedir({}),
      pedir({ c: "chg_NOEXISTE", t: FIRMA }),
      pedir({ c: "../x", t: firmaNotificacion(PEPPER, "../x") }),
      pedir({ c: COBRO, t: FIRMA.toUpperCase() + "00" }),
    ];
    procesar.mockClear();
    for (const req of casos) expect(await leer(await POST(req))).toEqual(valido);
    expect(procesar).not.toHaveBeenCalled();
  });

  it("cobro con firma válida pero inexistente: 200 idéntico (no revela si existe)", async () => {
    const ok = await leer(await POST(pedir({ c: COBRO, t: FIRMA })));
    procesar.mockResolvedValueOnce({ tipo: "sin_cobro" } as never);
    const otro = "chg_NOEXISTE";
    expect(await leer(await POST(pedir({ c: otro, t: firmaNotificacion(PEPPER, otro) })))).toEqual(ok);
  });

  it("Content-Length > 8 KB da 400 sin procesar", async () => {
    const r = await POST(pedir({ c: COBRO, t: FIRMA, headers: { "Content-Length": String(8 * 1024 + 1) } }));
    expect(r.status).toBe(400);
    expect(procesar).not.toHaveBeenCalled();
  });

  it("stream > 8 KB sin Content-Length: 200 genérico sin procesar", async () => {
    const trozo = new TextEncoder().encode("x".repeat(1024));
    let enviados = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        if (enviados++ < 10) ctrl.enqueue(trozo);
        else ctrl.close();
      },
    });
    const ok = await leer(await POST(pedir({ c: "chg_OTRO", t: "0".repeat(64) })));
    const r = await POST(pedir({ c: COBRO, t: FIRMA, body: stream }));
    expect(await leer(r)).toEqual(ok);
    expect(procesar).not.toHaveBeenCalled();
  });

  it("cuerpo inválido con firma válida: el mismo 200 genérico, sin procesar", async () => {
    const ok = await leer(await POST(pedir({ c: "chg_OTRO", t: "0".repeat(64) })));
    expect(await leer(await POST(pedir({ c: COBRO, t: FIRMA, body: "{" })))).toEqual(ok);
    expect(await leer(await POST(pedir({ c: COBRO, t: FIRMA, body: JSON.stringify({ order: "x".repeat(41) }) })))).toEqual(ok);
    expect(procesar).not.toHaveBeenCalled();
  });

  it("si procesar falla responde 200 y console.error no recibe el cuerpo ni PII", async () => {
    const espia = vi.spyOn(console, "error").mockImplementation(() => undefined);
    procesar.mockRejectedValueOnce(new Error(`fallo con ${CUERPO_PII}`));
    const r = await POST(pedir({ c: COBRO, t: FIRMA }));
    expect(r.status).toBe(200);
    expect(espia).toHaveBeenCalled();
    const logueado = JSON.stringify(espia.mock.calls);
    expect(logueado).not.toContain("pagador@");
    expect(logueado).not.toContain("KUA-ABC234");
    expect(logueado).not.toContain("trx1");
  });

  describe("URL de panel (sin c ni t)", () => {
    it("200 genérico idéntico, sin leer el cuerpo ni procesar, y log sin PII acotado por minuto", async () => {
      const espia = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const referencia = await leer(await POST(pedir({ c: COBRO, t: "0".repeat(64) })));
      procesar.mockClear();
      espia.mockClear();
      (globalThis as Record<symbol, unknown>)[Symbol.for("kuadrai.cobros.webhookPanel")] = undefined;

      const req = pedir({});
      const r = await POST(req);
      expect(await leer(r)).toEqual(referencia);
      expect(req.bodyUsed).toBe(false);
      expect(procesar).not.toHaveBeenCalled();

      // Más notificaciones dentro del mismo minuto: sin log nuevo.
      for (let i = 0; i < 5; i++) expect((await POST(pedir({}))).status).toBe(200);
      expect(procesar).not.toHaveBeenCalled();
      expect(espia).toHaveBeenCalledTimes(1);
      const logueado = JSON.stringify(espia.mock.calls);
      expect(logueado).not.toContain("pagador@");
      expect(logueado).not.toContain("KUA-ABC234");
      expect(logueado).not.toContain("trx1");
    });

    it("con solo uno de los dos parámetros sigue el camino normal (firma inválida, sin procesar)", async () => {
      const espia = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect((await POST(pedir({ c: COBRO }))).status).toBe(200);
      expect((await POST(pedir({ t: FIRMA }))).status).toBe(200);
      expect(procesar).not.toHaveBeenCalled();
      expect(espia).not.toHaveBeenCalled();
    });
  });
});
