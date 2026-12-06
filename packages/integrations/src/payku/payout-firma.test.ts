import { describe, expect, it } from "vitest";
import { cadenaFirmaPayku, firmarPayku, urlencodePhp } from "./payout-firma";

// Token ficticio de test (no es una credencial real).
const PRIVADO = "tkpr-test-ficticio";

const CUERPO = {
  email: "pyme@correo.kuadrai.test",
  subject: "Pago honorarios (dic)",
  currency: "CLP",
  order: "pp-chg_1",
  amount: 2000,
  accountbank_name: "Camila Rojas Pérez",
  accountbank_rut: "111111111",
  accountbank_sbif: "0001",
  accountbank_type: "2",
  accountbank_num: "123456789",
  url_notify: "https://app.kuadrai.test/api/payku/payout?t=abc",
};

describe("firma Sign de payout (inferida, TODO(sandbox))", () => {
  it("urlencode estilo PHP: espacio como +, ! * ' ( ) ~ codificados", () => {
    expect(urlencodePhp("a b!*'()~-_.é@/")).toBe("a+b%21%2A%27%28%29%7E-_.%C3%A9%40%2F");
  });

  it("cadena: path codificado, & y escalares en orden alfabético", () => {
    expect(cadenaFirmaPayku("/api/wallet/payout", CUERPO)).toBe(
      "%2Fapi%2Fwallet%2Fpayout&accountbank_name=Camila+Rojas+P%C3%A9rez&accountbank_num=123456789&accountbank_rut=111111111" +
        "&accountbank_sbif=0001&accountbank_type=2&amount=2000&currency=CLP&email=pyme%40correo.kuadrai.test&order=pp-chg_1" +
        "&subject=Pago+honorarios+%28dic%29&url_notify=https%3A%2F%2Fapp.kuadrai.test%2Fapi%2Fpayku%2Fpayout%3Ft%3Dabc",
    );
  });

  it("vector fijo: HMAC-SHA256 con el token privado", () => {
    expect(firmarPayku(PRIVADO, "/api/wallet/payout", CUERPO)).toBe("0950cb481937464f252a7859c6db6325daf6525ca8d8dddb18aa8846548280ac");
  });

  it("excluye objetos, arreglos, null y undefined; el orden de entrada no importa", () => {
    const conRuido = { ...CUERPO, additional_parameters: { order_ext: "x" }, lista: [1, 2], nada: null, indef: undefined };
    const invertido = Object.fromEntries(Object.entries(CUERPO).reverse());
    expect(firmarPayku(PRIVADO, "/api/wallet/payout", conRuido)).toBe(firmarPayku(PRIVADO, "/api/wallet/payout", CUERPO));
    expect(firmarPayku(PRIVADO, "/api/wallet/payout", invertido)).toBe(firmarPayku(PRIVADO, "/api/wallet/payout", CUERPO));
  });

  it("GET sin cuerpo: firma solo el path (queda `path&`)", () => {
    expect(cadenaFirmaPayku("/api/payoutv3/po123")).toBe("%2Fapi%2Fpayoutv3%2Fpo123&");
    expect(firmarPayku(PRIVADO, "/api/payoutv3/po123")).toBe("d6ffe05d3eb5e84ef0071800f3581e70b9a29604304d91792943ab834d70add8");
  });

  it("cambia si cambia un valor o el token", () => {
    const base = firmarPayku(PRIVADO, "/api/wallet/payout", CUERPO);
    expect(firmarPayku(PRIVADO, "/api/wallet/payout", { ...CUERPO, amount: 2001 })).not.toBe(base);
    expect(firmarPayku("otro-token", "/api/wallet/payout", CUERPO)).not.toBe(base);
  });

  it("token privado vacío: lanza sin incluir datos", () => {
    expect(() => firmarPayku("  ", "/api/wallet/payout", CUERPO)).toThrow(/token privado ausente/);
  });
});
