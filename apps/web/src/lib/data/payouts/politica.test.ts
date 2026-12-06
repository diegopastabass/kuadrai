import { describe, expect, it } from "vitest";
import { EstadoPayoutSchema, type EstadoPayout } from "@kuadrai/shared";
import { firmaNotificacion } from "../cobros/politica";
import {
  crearLimitador,
  evaluarTransicion,
  firmaNotificacionPayout,
  motivoSeguro,
  notificacionPayoutAutentica,
  urlNotifyPayout,
  type OrigenTransicion,
} from "./politica";

const PEPPER = "pepper-de-test-de-al-menos-32-bytes-xx";
const ESTADOS = EstadoPayoutSchema.options;

describe("máquina de estados del payout", () => {
  const PAYKU: EstadoPayout[] = ["pending", "processing", "success", "banking_error", "fraud_prevention"];
  const tablas: Record<OrigenTransicion, Record<EstadoPayout, EstadoPayout[]>> = {
    servidor: {
      reservado: ["pending", "processing", "fallido", "incierto"],
      pending: [],
      processing: [],
      incierto: [],
      success: [],
      banking_error: [],
      fraud_prevention: [],
      fallido: [],
    },
    reconsulta: {
      reservado: PAYKU,
      incierto: PAYKU,
      pending: ["processing", "success", "banking_error", "fraud_prevention"],
      processing: ["success", "banking_error", "fraud_prevention"],
      success: [],
      banking_error: [],
      fraud_prevention: [],
      fallido: [],
    },
  };

  for (const origen of ["servidor", "reconsulta"] as const) {
    for (const desde of ESTADOS) {
      for (const hacia of ESTADOS) {
        const esperado = desde === hacia ? "sin_cambios" : tablas[origen][desde].includes(hacia) ? "aplicar" : "invalida";
        it(`${origen}: ${desde} → ${hacia}: ${esperado}`, () => expect(evaluarTransicion(desde, hacia, origen)).toBe(esperado));
      }
    }
  }

  it("el servidor nunca llega a un estado que solo afirma Payku", () => {
    for (const desde of ESTADOS) for (const hacia of ["success", "banking_error", "fraud_prevention"] as const) {
      expect(evaluarTransicion(desde, hacia, "servidor")).not.toBe("aplicar");
    }
  });
});

describe("motivoSeguro", () => {
  it("deja pasar códigos y reemplaza texto libre", () => {
    expect(motivoSeguro("payku_banking_error")).toBe("payku_banking_error");
    expect(motivoSeguro("cuenta de Ana cerrada")).toBe("motivo_no_valido");
    expect(motivoSeguro(undefined)).toBeUndefined();
  });
});

describe("firma t del url_notify", () => {
  it("valida la firma propia y rechaza la de otro payout, la de cobros y basura", () => {
    const t = firmaNotificacionPayout(PEPPER, "pp-chg_1");
    expect(notificacionPayoutAutentica(PEPPER, "pp-chg_1", t)).toBe(true);
    expect(notificacionPayoutAutentica(PEPPER, "pp-chg_2", t)).toBe(false);
    expect(notificacionPayoutAutentica(PEPPER, "pp-chg_1", firmaNotificacion(PEPPER, "pp-chg_1"))).toBe(false);
    expect(notificacionPayoutAutentica(PEPPER, "pp-chg_1", null)).toBe(false);
    expect(notificacionPayoutAutentica(PEPPER, "../x", firmaNotificacionPayout(PEPPER, "../x"))).toBe(false);
    expect(notificacionPayoutAutentica("otro-pepper-de-al-menos-32-bytes-xxxx", "pp-chg_1", t)).toBe(false);
  });

  it("urlNotifyPayout solo con base https y sin tomar el path del origen", () => {
    const url = urlNotifyPayout("https://app.kuadrai.test/x, https://otro.test", PEPPER, "pp-chg_1");
    expect(url).toBe(`https://app.kuadrai.test/api/payku/payout?t=${firmaNotificacionPayout(PEPPER, "pp-chg_1")}`);
    expect(urlNotifyPayout("http://localhost:3000", PEPPER, "pp-chg_1")).toBeUndefined();
    expect(urlNotifyPayout(undefined, PEPPER, "pp-chg_1")).toBeUndefined();
    expect(urlNotifyPayout("https://app.kuadrai.test", PEPPER, "a/b")).toBeUndefined();
  });
});

describe("crearLimitador", () => {
  it("permite hasta el máximo por ventana y se reinicia", () => {
    const l = crearLimitador(2, 1000);
    expect([l.permitir(0), l.permitir(10), l.permitir(20)]).toEqual([true, true, false]);
    expect(l.permitir(1000)).toBe(true);
  });
});
