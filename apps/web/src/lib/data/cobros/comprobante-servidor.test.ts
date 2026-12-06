/** Lectura del comprobante (T-58) con Firestore en memoria: solo el dueño y solo cobros pagados. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-cami", roles: ["pyme"] } as { uid: string; roles: string[] } | null,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login" });
    return h.sesion;
  },
}));

const { obtenerComprobante, rutaComprobante } = await import("./comprobante-servidor");

const T0 = Date.parse("2026-12-05T15:00:00Z");

function cobro(id: string, ownerUid: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0,
    actualizadoEn: T0,
    referencia: "KUA-ABC123",
    provider: "payku",
    providerId: "trx-1",
    url: "https://des.payku.cl/x",
    monto: 18_000,
    asunto: "Taller de torno",
    estado: "pagado",
    pagadoEn: T0,
    origen: { tipo: "manual", id },
    ...extra,
  };
}

beforeEach(() => {
  h.fs = crearFirestoreMemoria();
  h.sesion = { uid: "u-cami", roles: ["pyme"] };
  h.fs.sembrar("users", "u-cami", { nombreVisible: "Camila‮ · Cerámica" });
  h.fs.sembrar("charges", "c-pagado", cobro("c-pagado", "u-cami"));
  h.fs.sembrar("charges", "c-pendiente", cobro("c-pendiente", "u-cami", { estado: "pendiente", pagadoEn: undefined }));
  h.fs.sembrar("charges", "c-ajeno", cobro("c-ajeno", "u-otro"));
});

describe("obtenerComprobante", () => {
  it("devuelve el comprobante de un cobro propio pagado, con el nombre del cobrador saneado", async () => {
    const c = await obtenerComprobante("c-pagado");
    expect(c).toMatchObject({ referencia: "KUA-ABC123", montoClp: "$18.000", medio: "payku", cobrador: "Camila · Cerámica" });
    expect(JSON.stringify(c)).not.toMatch(/payku\.cl|trx-1/);
  });

  it("null para un cobro ajeno, uno sin pagar, uno inexistente o un id inválido (sin distinguir)", async () => {
    expect(await obtenerComprobante("c-ajeno")).toBeNull();
    expect(await obtenerComprobante("c-pendiente")).toBeNull();
    expect(await obtenerComprobante("no-existe")).toBeNull();
    expect(await obtenerComprobante("../users/u-cami")).toBeNull();
  });

  it("rotula wallet solo con motivo de wallet Y payout success de este cobro y cobrador", async () => {
    h.fs.sembrar("charges", "c-wallet", cobro("c-wallet", "u-cami", { ultimoMotivo: "pagado_por_payout" }));
    h.fs.sembrar("payouts", "pp-c-wallet", { estado: "success", chargeId: "c-wallet", cobradorId: "u-cami" });
    expect((await obtenerComprobante("c-wallet"))?.medio).toBe("wallet_payku");
    // Payout de otro cobrador o aún en proceso: no calza con el motivo → sin comprobante.
    h.fs.sembrar("payouts", "pp-c-wallet", { estado: "success", chargeId: "c-wallet", cobradorId: "u-otro" });
    expect(await obtenerComprobante("c-wallet")).toBeNull();
    h.fs.sembrar("payouts", "pp-c-wallet", { estado: "en_proceso", chargeId: "c-wallet", cobradorId: "u-cami" });
    expect(await obtenerComprobante("c-wallet")).toBeNull();
  });

  it("pagado por el link y con payout success (pago doble): sin comprobante", async () => {
    h.fs.sembrar("charges", "c-link", cobro("c-link", "u-cami", { ultimoMotivo: "pago_verificado" }));
    h.fs.sembrar("payouts", "pp-c-link", { estado: "success", chargeId: "c-link", cobradorId: "u-cami" });
    expect(await obtenerComprobante("c-link")).toBeNull();
  });

  it("sin comprobante si el cobro quedó como posible pago doble", async () => {
    h.fs.sembrar("charges", "c-doble", cobro("c-doble", "u-cami", { ultimoMotivo: "posible_pago_doble" }));
    expect(await obtenerComprobante("c-doble")).toBeNull();
  });

  it("sin sesión redirige al login", async () => {
    h.sesion = null;
    await expect(obtenerComprobante("c-pagado")).rejects.toThrow("NEXT_REDIRECT");
  });

  it("rutaComprobante codifica el id", () => {
    expect(rutaComprobante("c-pagado")).toBe("/cobros/c-pagado/comprobante");
  });
});
