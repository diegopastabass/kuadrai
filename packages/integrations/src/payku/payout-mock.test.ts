import { describe, expect, it, vi } from "vitest";
import { ErrorPayout, PaykuPayoutAdapter, type CrearPayoutInput } from "./payout-adapter";
import { crearPayoutProvider, esPayoutMock } from "./payout-fabrica";
import { MockPayoutAdapter, crearAlmacenPayoutMock, idPayoutMock } from "./payout-mock";

const base = (order: string, monto: number): CrearPayoutInput => ({
  order,
  monto,
  email: "pyme@correo.kuadrai.test",
  subject: "Pago honorarios",
  cuenta: { accountbank_name: "Camila Rojas", accountbank_rut: "111111111", accountbank_sbif: "0001", accountbank_type: "2", accountbank_num: "123456789" },
});

describe("MockPayoutAdapter (montos del sandbox)", () => {
  it.each([1000, 2000, 3000])("%i → success de inmediato", async (monto) => {
    const m = new MockPayoutAdapter();
    const { identificadorPayout } = await m.crearPayout(base(`pp-${monto}`, monto));
    expect(identificadorPayout).toBe(`mockpo_pp-${monto}`);
    expect(await m.consultarPayout(identificadorPayout)).toMatchObject({ estado: "success", order: `pp-${monto}`, monto });
  });

  it.each([1500, 2500, 3500])("%i → banking_error", async (monto) => {
    const m = new MockPayoutAdapter();
    const { identificadorPayout } = await m.crearPayout(base(`pp-${monto}`, monto));
    expect((await m.consultarPayout(identificadorPayout)).estado).toBe("banking_error");
  });

  it("otro monto: processing y luego success", async () => {
    const m = new MockPayoutAdapter();
    const { identificadorPayout } = await m.crearPayout(base("pp-x", 18_000));
    expect((await m.consultarPayout(identificadorPayout)).estado).toBe("processing");
    expect((await m.consultarPayout(identificadorPayout)).estado).toBe("success");
  });

  it("valida igual que el real, rechaza duplicados y no guarda la cuenta", async () => {
    const almacen = crearAlmacenPayoutMock();
    const m = new MockPayoutAdapter(almacen);
    await expect(m.crearPayout(base("pp-1", 300_001))).rejects.toMatchObject({ codigo: "entrada_invalida" });
    await m.crearPayout(base("pp-1", 2000));
    await expect(m.crearPayout(base("pp-1", 2000))).rejects.toMatchObject({ codigo: "duplicado" });
    expect(JSON.stringify([...almacen.payouts.values()])).not.toMatch(/111111111|Camila|123456789/);
  });

  it("consulta desconocida o id inválido", async () => {
    const m = new MockPayoutAdapter();
    await expect(m.consultarPayout("mockpo_nada")).rejects.toMatchObject({ codigo: "no_encontrado" });
    await expect(m.consultarPayout("../x")).rejects.toMatchObject({ codigo: "id_invalido" });
  });

  it("registrarExistente rehidrata sin pisar", async () => {
    const m = new MockPayoutAdapter();
    m.registrarExistente({ order: "pp-r", monto: 1500 });
    m.registrarExistente({ order: "pp-r", monto: 1000 });
    expect((await m.consultarPayout(idPayoutMock("pp-r"))).estado).toBe("banking_error");
  });
});

describe("crearPayoutProvider", () => {
  const ENV = { PAYKU_ENV: "development", PAYKU_PUBLIC_TOKEN: "tkpu-test", PAYKU_PRIVATE_TOKEN: "tkpr-test" };

  it("en emulador usa el mock aunque haya tokens", () => {
    expect(esPayoutMock(crearPayoutProvider(ENV, { permitirMock: true }))).toBe(true);
  });

  it("con tokens y sin mock → adaptador real (sandbox)", () => {
    expect(crearPayoutProvider(ENV, { fetch: vi.fn<typeof fetch>() })).toBeInstanceOf(PaykuPayoutAdapter);
  });

  it("sin tokens y sin mock → configuracion (falla cerrado)", () => {
    expect(() => crearPayoutProvider({ PAYKU_ENV: "development", PAYKU_PUBLIC_TOKEN: "tkpu" })).toThrow(ErrorPayout);
  });

  it("con tokens pero fuera del sandbox → fuera_de_sandbox", () => {
    expect(() => crearPayoutProvider({ ...ENV, PAYKU_ENV: "production" })).toThrow(expect.objectContaining({ codigo: "fuera_de_sandbox" }));
  });
});
