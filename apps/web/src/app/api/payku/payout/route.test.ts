/**
 * Webhook de PayOut: t inválido, payload con estado falso (manda la reconsulta),
 * duplicados idempotentes, `customer` descartado y rate limit. Firestore en
 * memoria + auditoría real; el proveedor es un doble sin red.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { verificarCadena } from "@kuadrai/crypto";
import type { AuditEvent, EstadoPayout } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";
import { firmaNotificacion } from "@/lib/data/cobros/politica";
import { firmaNotificacionPayout } from "@/lib/data/payouts/politica";

const PEPPER = "pepper-de-test-de-al-menos-32-bytes-xx";
const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  estadoPayku: "success" as EstadoPayout,
  consultar: null as unknown as ReturnType<typeof vi.fn<(id: string) => Promise<unknown>>>,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("@/lib/crypto/sealer", () => ({ pepperTokens: () => PEPPER }));
vi.mock("@/lib/data/payouts/proveedor", () => ({
  obtenerProveedorPayout: () => ({ nombre: "payku", consultarPayout: (id: string) => h.consultar(id) }),
}));

const { POST } = await import("./route");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const PP = "pp-chg_1";
const PYME = "u-pyme";
const T = firmaNotificacionPayout(PEPPER, PP);
const CUSTOMER = { name: "Camila Rojas", phone: "+56900000000", document: "111111111", number: "123456789" };

function pedir(cuerpo: unknown, t: string | null = T, headers: Record<string, string> = {}): NextRequest {
  const q = t === null ? "" : `?${new URLSearchParams({ t }).toString()}`;
  return new NextRequest(`https://app.kuadrai.test/api/payku/payout${q}`, {
    method: "POST",
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
    headers: { "Content-Type": "application/json", ...headers },
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

const payload = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 1,
  identifier_payout: "po123",
  order: PP,
  status,
  update_at: "2026-12-05 12:00:00",
  customer: CUSTOMER,
  ...extra,
});

const auditoria = (uid = PYME) => (Object.values(h.fs.docs("audit")) as AuditEvent[]).filter((e) => e.ownerUid === uid).sort((a, b) => a.id.localeCompare(b.id));
const todo = () => JSON.stringify([h.fs.docs("payouts"), h.fs.docs("preparedPayments"), h.fs.docs("charges"), h.fs.docs("audit")]);

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.setSystemTime(T0);
  // Limitador nuevo por test.
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("kuadrai.payouts.limitadorWebhook.previo")];
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("kuadrai.payouts.limitadorWebhook.autentico")];
  h.estadoPayku = "success";
  h.consultar = vi.fn(async (id: string) => ({ identificadorPayout: id, estado: h.estadoPayku, order: PP, monto: 2000 }));
  h.fs = crearFirestoreMemoria({
    payouts: {
      [PP]: {
        id: PP, ownerUid: PYME, creadoEn: T0 - 60_000, actualizadoEn: T0 - 60_000, preparedPaymentId: PP, chargeId: "chg_1",
        cobradorId: "u-cami", payoutAccountId: "pa-1", monto: 2000, estado: "pending", identificadorPayout: "po123", firmaHash: "a".repeat(64),
      },
    },
    charges: {
      chg_1: {
        id: "chg_1", ownerUid: "u-cami", creadoEn: T0 - 1e6, actualizadoEn: T0 - 1e6, referencia: "KUA-ABCDEF", provider: "payku", providerId: "trx_1",
        url: "https://des.payku.cl/gateway/trx_1", monto: 2000, asunto: "Honorarios", estado: "enviado", origen: { tipo: "acuerdo", id: "agr-1" },
      },
    },
    preparedPayments: {
      [PP]: {
        id: PP, ownerUid: PYME, creadoEn: T0 - 1e5, actualizadoEn: T0 - 1e5, chargeId: "chg_1", cobradorId: "u-cami", monto: 2000,
        verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
        puntajeRiesgo: 0, motivosBloqueo: [], estado: "listo",
      },
    },
  });
});

describe("POST /api/payku/payout", () => {
  it("t válido: reconsulta y aplica; nunca guarda el customer", async () => {
    const r = await POST(pedir(payload("success")));
    expect(r.status).toBe(200);
    expect(h.consultar).toHaveBeenCalledWith("po123");
    expect(h.fs.leer("payouts", PP)!.estado).toBe("success");
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("pagado_por_usuario");
    expect(h.fs.leer("charges", "chg_1")!.estado).toBe("pagado");
    expect(auditoria().map((e) => [e.accion, e.actor.tipo])).toEqual([
      ["payout.estado", "webhook"],
      ["payout.notificacion", "webhook"],
    ]);
    expect(auditoria()[1]).toMatchObject({ resultado: "ok", motivo: "reconsulta=procesado" });
    expect(JSON.stringify(auditoria())).not.toContain("po123");
    for (const dato of Object.values(CUSTOMER)) expect(todo()).not.toContain(dato);
    const cabeza = h.fs.leer("auditHeads", PYME) as { hash: string };
    expect(verificarCadena(auditoria(), { cabezaEsperada: cabeza.hash }).ok).toBe(true);
  });

  it("t inválido, ausente, de cobros o de otro payout: mismo 200 genérico, sin consultar ni escribir", async () => {
    const valido = await (await POST(pedir(payload("success"), "0".repeat(64)))).text();
    const casos = [
      pedir(payload("success"), null),
      pedir(payload("success"), firmaNotificacion(PEPPER, PP)),
      pedir(payload("success"), firmaNotificacionPayout(PEPPER, "pp-otro")),
      pedir(payload("success"), T.toUpperCase() + "00"),
      pedir(payload("success", { order: "pp-otro" })),
    ];
    for (const req of casos) {
      const r = await POST(req);
      expect(r.status).toBe(200);
      expect(await r.text()).toBe(valido);
    }
    expect(h.consultar).not.toHaveBeenCalled();
    expect(h.fs.commits).toHaveLength(0);
  });

  it("payload dice success pero la reconsulta dice banking_error: manda la reconsulta", async () => {
    h.estadoPayku = "banking_error";
    await POST(pedir(payload("success")));
    expect(h.fs.leer("payouts", PP)!.estado).toBe("banking_error");
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("bloqueado");
  });

  it("payload dice success pero la reconsulta dice processing: no se marca pagado", async () => {
    h.estadoPayku = "processing";
    await POST(pedir(payload("success")));
    expect(h.fs.leer("payouts", PP)!.estado).toBe("processing");
    expect(h.fs.leer("preparedPayments", PP)!.estado).toBe("listo");
  });

  it("duplicado: 200 rápido, sin nueva reconsulta ni cambios; solo se audita la notificación", async () => {
    await POST(pedir(payload("success")));
    const antes = h.fs.docs("payouts");
    vi.setSystemTime(T0 + 60_000);
    const r = await POST(pedir(payload("success")));
    expect(r.status).toBe(200);
    expect(h.consultar).toHaveBeenCalledTimes(1);
    expect(h.fs.docs("payouts")).toEqual(antes);
    expect(auditoria().at(-1)).toMatchObject({ accion: "payout.notificacion", motivo: "reconsulta=terminal" });
    expect(auditoria().filter((e) => e.accion === "payout.estado")).toHaveLength(1);
  });

  it("acepta form-urlencoded y cuerpo inválido da 200 sin procesar", async () => {
    await POST(pedir(`order=${PP}&identifier_payout=po123&status=success`, T, { "Content-Type": "application/x-www-form-urlencoded" }));
    expect(h.consultar).toHaveBeenCalledTimes(1);
    h.consultar.mockClear();
    expect((await POST(pedir("{no json"))).status).toBe(200);
    expect((await POST(pedir({ status: "success" }))).status).toBe(200);
    expect(h.consultar).not.toHaveBeenCalled();
  });

  it("cuerpo de más de 8 KB → 400", async () => {
    const r = await POST(pedir(payload("success"), T, { "Content-Length": String(9 * 1024) }));
    expect(r.status).toBe(400);
  });

  it("rate limit previo: 600 sin credenciales no agotan el cupo autenticado; pasado eso, 429", async () => {
    for (let i = 0; i < 599; i++) await POST(pedir(payload("success"), "0".repeat(64)));
    // La notificación auténtica todavía entra (no la bloquean las 60 sin credenciales).
    expect((await POST(pedir(payload("success")))).status).toBe(200);
    expect(h.consultar).toHaveBeenCalledTimes(1);
    expect((await POST(pedir(payload("success")))).status).toBe(429);
  });

  it("rate limit autenticado: más de 60 notificaciones válidas por minuto → 429", async () => {
    h.fs.sembrar("payouts", PP, { ...h.fs.leer("payouts", PP)!, estado: "success" });
    for (let i = 0; i < 60; i++) expect((await POST(pedir(payload("success")))).status).toBe(200);
    expect((await POST(pedir(payload("success")))).status).toBe(429);
    vi.setSystemTime(T0 + 61_000);
    expect((await POST(pedir(payload("success")))).status).toBe(200);
  });

  it("si la reconsulta falla responde 200 y deja el estado", async () => {
    h.consultar.mockRejectedValueOnce(Object.assign(new Error("Error de payout: incierto"), { codigo: "incierto" }));
    const r = await POST(pedir(payload("success")));
    expect(r.status).toBe(200);
    expect(h.fs.leer("payouts", PP)!.estado).toBe("pending");
  });
});
