import { describe, expect, it } from "vitest";
import { verificarPago, type CrearCobroInput } from "@kuadrai/shared";
import { ErrorPago } from "./errores";
import { crearPaymentProvider, esProveedorMock } from "./fabrica";
import { MockPaymentAdapter, crearAlmacenMock } from "./mock-adapter";
import { PaykuAdapter } from "./payku-adapter";

const ENTRADA: CrearCobroInput = {
  referencia: "KUA-MOCK22",
  monto: 25_000,
  asunto: "Set de platos",
  emailPagador: "pagador@correo.kuadrai.test",
  urlRetorno: "http://localhost:3000/cobros",
};

describe("MockPaymentAdapter", () => {
  it("crea un cobro con url https de checkout mock y estado register", async () => {
    const mock = new MockPaymentAdapter();
    const r = await mock.crearCobro(ENTRADA);
    expect(r).toEqual({ providerId: "mock_KUA-MOCK22", url: "https://checkout.mock.kuadrai.test/mock_KUA-MOCK22" });
    expect(await mock.consultarCobro(r.providerId)).toEqual({
      providerId: "mock_KUA-MOCK22",
      estado: "register",
      referencia: "KUA-MOCK22",
      monto: 25_000,
      moneda: "CLP",
    });
  });

  it("simularPago cambia el estado y deja pagadoEn; verificarPago lo acepta", async () => {
    const mock = new MockPaymentAdapter(crearAlmacenMock(), { ahora: () => 1_700_000_000_000 });
    const { providerId } = await mock.crearCobro(ENTRADA);
    mock.simularPago(providerId, "success");
    const estado = await mock.consultarCobro(providerId);
    expect(estado.estado).toBe("success");
    expect(estado.pagadoEn).toBe(1_700_000_000_000);
    expect(verificarPago({ referencia: "KUA-MOCK22", monto: 25_000, providerId }, estado)).toEqual({ ok: true });
  });

  it("el almacén es inyectable y compartido entre instancias", async () => {
    const almacen = crearAlmacenMock();
    const { providerId } = await new MockPaymentAdapter(almacen).crearCobro(ENTRADA);
    new MockPaymentAdapter(almacen).simularPago(providerId, "rejected");
    expect((await new MockPaymentAdapter(almacen).consultarCobro(providerId)).estado).toBe("rejected");
  });

  it("valida entrada, rechaza duplicados e ids desconocidos", async () => {
    const mock = new MockPaymentAdapter();
    await expect(mock.crearCobro({ ...ENTRADA, monto: -1 })).rejects.toBeInstanceOf(ErrorPago);
    await mock.crearCobro(ENTRADA);
    await expect(mock.crearCobro(ENTRADA)).rejects.toMatchObject({ codigo: "duplicado" });
    await expect(mock.consultarCobro("mock_NOEXISTE")).rejects.toMatchObject({ codigo: "no_encontrado" });
    await expect(mock.consultarCobro("../x")).rejects.toMatchObject({ codigo: "id_invalido" });
    expect(() => mock.simularPago("mock_NOEXISTE", "success")).toThrow(ErrorPago);
  });

  it("registrarExistente rehidrata sin pisar un cobro existente", async () => {
    const mock = new MockPaymentAdapter();
    const { providerId } = await mock.crearCobro(ENTRADA);
    mock.simularPago(providerId, "success");
    mock.registrarExistente({ providerId, referencia: "KUA-MOCK22", monto: 1 });
    expect((await mock.consultarCobro(providerId)).estado).toBe("success");
    mock.registrarExistente({ providerId: "mock_KDR-CAM-AAAAA", referencia: "KDR-CAM-AAAAA", monto: 18_000 });
    expect((await mock.consultarCobro("mock_KDR-CAM-AAAAA")).monto).toBe(18_000);
  });
});

describe("crearPaymentProvider", () => {
  it("sin token y con permiso explícito devuelve el mock", () => {
    const p = crearPaymentProvider({}, { permitirMock: true });
    expect(p.nombre).toBe("mock");
    expect(esProveedorMock(p)).toBe(true);
    expect(crearPaymentProvider({ PAYKU_PUBLIC_TOKEN: "  " }, { permitirMock: true }).nombre).toBe("mock");
  });

  it("sin token y sin permiso falla cerrado (nunca cae al mock por defecto)", () => {
    expect(() => crearPaymentProvider({})).toThrow(/configuracion/);
    expect(() => crearPaymentProvider({ PAYKU_PUBLIC_TOKEN: "" }, { permitirMock: false })).toThrow(ErrorPago);
  });

  it("con token devuelve Payku en sandbox y bloquea producción", () => {
    const p = crearPaymentProvider({ PAYKU_PUBLIC_TOKEN: "tkpu-test-ficticio", PAYKU_ENV: "development" });
    expect(p).toBeInstanceOf(PaykuAdapter);
    expect(esProveedorMock(p)).toBe(false);
    expect(() => crearPaymentProvider({ PAYKU_PUBLIC_TOKEN: "tkpu-test-ficticio", PAYKU_ENV: "production" })).toThrow(ErrorPago);
  });
});
