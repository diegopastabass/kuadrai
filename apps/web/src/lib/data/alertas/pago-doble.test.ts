/** Alerta visible de posible pago doble (T-44c): determinista, idempotente y sin datos de terceros. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AlertSchema } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));

const { idAlertaPagoDoble, registrarAlertaPagoDoble, resumenPagoDoble } = await import("./pago-doble");

beforeEach(() => {
  h.fs = crearFirestoreMemoria();
});

describe("alerta de pago doble", () => {
  it("crea una alerta abierta, alta y sin retención que propone el reembolso; repetir no duplica", async () => {
    expect(await registrarAlertaPagoDoble({ ownerUid: "u-cami", recursoId: "chg-1", monto: 18_000, origen: "payin" })).toBe(true);
    expect(await registrarAlertaPagoDoble({ ownerUid: "u-cami", recursoId: "chg-1", monto: 18_000, origen: "payin" })).toBe(false);
    const alertas = Object.values(h.fs.docs("alerts"));
    expect(alertas).toHaveLength(1);
    const a = AlertSchema.parse(alertas[0]);
    expect(a).toMatchObject({ id: idAlertaPagoDoble("u-cami", "chg-1"), ownerUid: "u-cami", tipo: "posible_pago_doble", severidad: "alta", estado: "abierta" });
    expect(a.retencion.activa).toBe(false);
    expect(a.resumen).toBe(resumenPagoDoble("payin", 18_000));
    expect(a.resumen).toMatch(/\$18\.000.*reembolsar.*kuadrAI no lo hace por ti\.$/);
    expect(a.resumen.length).toBeLessThanOrEqual(300);
    expect(resumenPagoDoble("payout", 300_000).length).toBeLessThanOrEqual(300);
  });

  it("el id depende del dueño y del recurso", () => {
    expect(idAlertaPagoDoble("u-a", "x")).toMatch(/^pd-[0-9a-f]{40}$/);
    expect(idAlertaPagoDoble("u-a", "x")).not.toBe(idAlertaPagoDoble("u-b", "x"));
    expect(idAlertaPagoDoble("u-a", "x")).not.toBe(idAlertaPagoDoble("u-a", "y"));
  });
});
