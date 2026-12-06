/**
 * "Cobrar esta boleta" con Firestore en memoria. Se reemplazan la sesión, el
 * Admin SDK, `next/cache` y el núcleo `crearCobroInterno` (tiene sus propios
 * tests): aquí se prueba qué se cobra, por cuánto y cuándo se rechaza.
 * Datos 100 % sintéticos.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calcularRetencion } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-diego", roles: ["freelancer"] as string[] },
  crear: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({ requerirSesion: async () => h.sesion }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../cobros/crear", () => ({ crearCobroInterno: h.crear }));

const { cobrarBoletaAccion } = await import("./acciones-cobro");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const INICIAL = { estado: "inicial" } as const;
const base = (id: string, ownerUid = "u-diego"): Datos => ({ id, ownerUid, creadoEn: T0 - 1000, actualizadoEn: T0 - 1000 });

const acuerdo = (extra: Datos = {}): Datos => ({
  ...base("agr-1"),
  freelancerUid: "u-diego",
  clienteId: "cp-austral",
  clienteUid: "u-rodrigo",
  servicio: "Portal de clientes",
  tarifa: { unidad: "dia", monto: 85_000 },
  periodo: { desde: "2026-11-02", hasta: "2026-12-31" },
  diasHabilesSolamente: true,
  permiteMedioDia: true,
  permiteHorasExtra: false,
  clienteRetiene: true,
  requiereBte: false,
  estado: "activo",
  origen: "manual",
  ...extra,
});

function boleta(id: string, bruto: number, extra: Datos = {}): Datos {
  const r = calcularRetencion(bruto, 1525);
  return {
    ...base(id),
    tipo: "BHE",
    folio: id.toUpperCase(),
    fechaEmision: "2026-11-10",
    agreementId: "agr-1",
    periodo: { desde: "2026-11-02", hasta: "2026-11-06" },
    bruto,
    retencion: r.retencion,
    liquido: r.liquido,
    tasaBp: 1525,
    conRetencion: true,
    origen: "mock",
    cruce: { estado: "calza", diferencias: [] },
    ...extra,
  };
}

const cobro = (id: string, monto: number, estado: string): Datos => ({
  ...base(id),
  referencia: `KDR-DIE-${id.toUpperCase()}`,
  provider: "mock",
  providerId: `mock_${id}`,
  url: `https://pagos.mock.kuadrai.test/c/${id}`,
  monto,
  asunto: "Honorarios",
  estado,
  origen: { tipo: "acuerdo", id: "agr-1" },
  pagadorEmailSealed: { v: 1, kmsKeyVersion: "test", iv: "aXY=", tag: "dGFn", ct: "Y3Q=", wrappedDek: "ZGVr" },
});

const LIQUIDO_340 = calcularRetencion(340_000, 1525).liquido;
const entrada = (receiptId: string, emailPagador = "pagos@austral.demo.kuadrai.test") => ({ agreementId: "agr-1", receiptId, emailPagador });

function sembrar(extra: { receipts?: Record<string, Datos>; charges?: Record<string, Datos>; agreements?: Record<string, Datos>; rateLimits?: Record<string, Datos> } = {}) {
  h.fs = crearFirestoreMemoria({
    agreements: extra.agreements ?? { "agr-1": acuerdo() },
    receipts: { "rc-calza": boleta("rc-calza", 340_000), ...extra.receipts },
    charges: extra.charges ?? {},
    rateLimits: extra.rateLimits ?? {},
  });
}

beforeEach(() => {
  h.sesion = { uid: "u-diego", roles: ["freelancer"] };
  h.crear.mockReset();
  h.crear.mockResolvedValue({ ok: true, cobro: { id: "chg-nuevo", referencia: "KDR-DIE-NUEVO", url: "https://pagos.mock.kuadrai.test/c/x" } });
  sembrar();
});

describe("cobrarBoletaAccion", () => {
  it("boleta que calza: crea el cobro por el líquido, con origen acuerdo y asunto con folio", async () => {
    const r = await cobrarBoletaAccion(INICIAL, entrada("rc-calza"));
    expect(r).toMatchObject({ estado: "ok", id: "chg-nuevo" });
    expect(h.crear).toHaveBeenCalledTimes(1);
    expect(h.crear).toHaveBeenCalledWith("u-diego", {
      monto: LIQUIDO_340,
      asunto: "Honorarios Portal de clientes · BHE folio RC-CALZA",
      emailPagador: "pagos@austral.demo.kuadrai.test",
      origen: { tipo: "acuerdo", id: "agr-1" },
    });
  });

  it("sin retención cobra el bruto", async () => {
    sembrar({ receipts: { "rc-sin": boleta("rc-sin", 200_000, { conRetencion: false, retencion: 0, liquido: 200_000 }) } });
    await cobrarBoletaAccion(INICIAL, entrada("rc-sin"));
    expect(h.crear.mock.calls[0]![1].monto).toBe(200_000);
  });

  it("ya tiene un cobro vivo del mismo monto: no crea otro", async () => {
    sembrar({ charges: { c1: cobro("c1", LIQUIDO_340, "enviado") } });
    const r = await cobrarBoletaAccion(INICIAL, entrada("rc-calza"));
    expect(r).toMatchObject({ estado: "error", errores: [expect.stringContaining("KDR-DIE-C1")] });
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("un cobro anulado no bloquea volver a cobrar", async () => {
    sembrar({ charges: { c1: cobro("c1", LIQUIDO_340, "anulado") } });
    expect((await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).estado).toBe("ok");
  });

  it("boleta que no calza o sin cruzar: rechaza", async () => {
    sembrar({ receipts: { "rc-no": boleta("rc-no", 425_000, { cruce: { estado: "no_calza", diferencias: ["Un día de más"] } }), "rc-sin-cruce": boleta("rc-sin-cruce", 170_000, { cruce: undefined }) } });
    for (const id of ["rc-no", "rc-sin-cruce"]) {
      expect((await cobrarBoletaAccion(INICIAL, entrada(id))).estado).toBe("error");
    }
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("boleta ajena, de otro acuerdo o sin vincular: no la encuentra", async () => {
    sembrar({
      receipts: {
        "rc-ajena": { ...boleta("rc-ajena", 340_000), ownerUid: "u-otra" },
        "rc-otro": boleta("rc-otro", 340_000, { agreementId: "agr-2" }),
        "rc-suelta": boleta("rc-suelta", 340_000, { agreementId: undefined }),
      },
    });
    for (const id of ["rc-ajena", "rc-otro", "rc-suelta"]) {
      expect((await cobrarBoletaAccion(INICIAL, entrada(id))).estado).toBe("error");
    }
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("acuerdo ajeno, cancelado o en borrador: rechaza", async () => {
    for (const ag of [acuerdo({ ownerUid: "u-otra", freelancerUid: "u-otra" }), acuerdo({ estado: "cancelado" }), acuerdo({ estado: "borrador" })]) {
      sembrar({ agreements: { "agr-1": ag } });
      expect((await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).estado).toBe("error");
    }
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("sin rol freelancer: rechaza", async () => {
    h.sesion = { uid: "u-diego", roles: ["pyme"] };
    expect((await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).estado).toBe("error");
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("correo inválido o campos extra: error por campo, sin crear nada", async () => {
    const r = await cobrarBoletaAccion(INICIAL, entrada("rc-calza", "no-es-correo"));
    expect(r).toMatchObject({ estado: "error", porCampo: { emailPagador: expect.any(String) } });
    // @ts-expect-error campo que no existe en la entrada: Zod estricto lo rechaza
    expect((await cobrarBoletaAccion(INICIAL, { ...entrada("rc-calza"), monto: 1 })).estado).toBe("error");
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("si el núcleo falla (cupo, proveedor), muestra su mensaje y libera la reserva", async () => {
    h.crear.mockResolvedValue({ ok: false, motivo: "limite", mensaje: "Llegaste al máximo de 20 cobros por hora." });
    expect(await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).toEqual({ estado: "error", errores: ["Llegaste al máximo de 20 cobros por hora."] });
    expect(h.fs.leer("rateLimits", "lock-boleta-u-diego-rc-calza")).toBeUndefined();
  });

  it("si el proveedor falla, la reserva NO se libera (el link pudo quedar creado en Payku)", async () => {
    h.crear.mockResolvedValue({ ok: false, motivo: "proveedor", mensaje: "Payku no respondió." });
    expect((await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).estado).toBe("error");
    expect(h.fs.leer("rateLimits", "lock-boleta-u-diego-rc-calza")).toMatchObject({ ownerUid: "u-diego" });
    expect(await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).toMatchObject({ errores: [expect.stringContaining("Ya estamos creando")] });
    expect(h.crear).toHaveBeenCalledTimes(1);
  });

  it("si la reserva venció y otra petición la tomó, al fallar no se borra la ajena", async () => {
    h.crear.mockImplementationOnce(async () => {
      h.fs.sembrar("rateLimits", "lock-boleta-u-diego-rc-calza", { ownerUid: "u-diego", hasta: Date.now() + 60_000, token: "otra-peticion" });
      return { ok: false, motivo: "limite", mensaje: "Llegaste al máximo." };
    });
    expect((await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).estado).toBe("error");
    expect(h.fs.leer("rateLimits", "lock-boleta-u-diego-rc-calza")).toMatchObject({ token: "otra-peticion" });
  });

  it("si el cobro aparece entre el primer chequeo y la reserva: relee y no crea otro", async () => {
    const original = h.fs.db.runTransaction.bind(h.fs.db);
    let primera = true;
    vi.spyOn(h.fs.db, "runTransaction").mockImplementation(((fn: Parameters<typeof original>[0]) => {
      if (primera) {
        primera = false;
        h.fs.sembrar("charges", "chg-otro", cobro("chg-otro", LIQUIDO_340, "pendiente"));
      }
      return original(fn);
    }) as typeof h.fs.db.runTransaction);
    const r = await cobrarBoletaAccion(INICIAL, entrada("rc-calza"));
    expect(r).toMatchObject({ estado: "error", errores: [expect.stringContaining("ya tiene un cobro")] });
    expect(h.crear).not.toHaveBeenCalled();
    expect(h.fs.leer("rateLimits", "lock-boleta-u-diego-rc-calza")).toBeUndefined();
  });

  it("con la boleta reservada por otra petición en curso: no crea un segundo cobro", async () => {
    sembrar({ rateLimits: { "lock-boleta-u-diego-rc-calza": { ownerUid: "u-diego", hasta: Date.now() + 60_000 } } });
    const r = await cobrarBoletaAccion(INICIAL, entrada("rc-calza"));
    expect(r).toMatchObject({ estado: "error", errores: [expect.stringContaining("Ya estamos creando")] });
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("una reserva vencida no bloquea, y tras crear queda reservada", async () => {
    sembrar({ rateLimits: { "lock-boleta-u-diego-rc-calza": { ownerUid: "u-diego", hasta: Date.now() - 1 } } });
    expect((await cobrarBoletaAccion(INICIAL, entrada("rc-calza"))).estado).toBe("ok");
    expect(h.fs.leer("rateLimits", "lock-boleta-u-diego-rc-calza")).toMatchObject({ ownerUid: "u-diego", hasta: expect.any(Number) });
  });

  it("dos peticiones simultáneas: solo una llega a crear el cobro", async () => {
    let soltar!: () => void;
    h.crear.mockImplementationOnce(
      () => new Promise((res) => (soltar = () => res({ ok: true, cobro: { id: "chg-1", referencia: "KDR-DIE-UNO", url: "https://x.payku.cl/c" } }))),
    );
    const primera = cobrarBoletaAccion(INICIAL, entrada("rc-calza"));
    await vi.waitFor(() => expect(h.crear).toHaveBeenCalledTimes(1));
    const segunda = await cobrarBoletaAccion(INICIAL, entrada("rc-calza"));
    soltar();
    expect((await primera).estado).toBe("ok");
    expect(segunda.estado).toBe("error");
    expect(h.crear).toHaveBeenCalledTimes(1);
  });
});
