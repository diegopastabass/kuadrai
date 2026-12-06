/**
 * T-48: el buscador genérico de datos sensibles encuentra lo que debe (para que
 * los tests que lo usan puedan fallar) y no confunde hashes, ids ni timestamps.
 * Datos 100 % sintéticos.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buscarDatosSensibles, llamadasDeConsola } from "./datos-sensibles";

/** JWS ficticio armado en tiempo de ejecución (un literal lo marca gitleaks). */
const b64 = (o: unknown) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const jwsFicticio = () => `${b64({ alg: "HS256" })}.${b64({ uid: "u-rodrigo" })}.${b64("signatura-de-test")}`;

const tipos = (v: unknown[], o?: Parameters<typeof buscarDatosSensibles>[1]) => buscarDatosSensibles(v, o).map((x) => x.tipo);

describe("buscarDatosSensibles", () => {
  it.each([
    ["RUT con puntos y guion", "titular 15.432.987-0", "rut"],
    ["RUT con guion", { motivo: "rut=15432987-0" }, "rut"],
    ["RUT con K", "rut 1.000.005-K", "rut"],
    ["RUT con puntos sin guion", "15.432.9870", "rut"],
    ["correo", { a: ["x", { b: "camila@correo.kuadrai.test" }] }, "email"],
    ["celular con +56", "llámame al +56 9 1234 5678", "telefono"],
    ["celular E.164 sin +", "desde=56912345678", "telefono"],
    ["celular de 9 dígitos", "912345678", "telefono"],
    ["JWS de la wallet", `firma ${jwsFicticio()}`, "jws"],
    ["firma de webhook", `x-hub-signature-256: sha256=${"ab".repeat(32)}`, "firma_webhook"],
    ["Bearer", "Authorization: Bearer tkpu-test-ficticio", "bearer"],
    ["Error con datos en el mensaje", new Error("cuenta de 15.432.987-0"), "rut"],
  ])("detecta %s", (_n, valor, tipo) => {
    expect(tipos([valor])).toContain(tipo);
  });

  it("detecta literales del test también sin ceros a la izquierda ni separadores", () => {
    expect(tipos(["cuenta 9876543217"], { literales: ["009876543217"] })).toEqual(["literal"]);
    expect(tipos(["rut 154329870"], { literales: ["15.432.987-0"] })).toEqual(["literal"]);
    expect(tipos(["Diego Andrés Morales"], { literales: ["Morales"] })).toEqual(["literal"]);
  });

  it("no confunde hashes, ids, timestamps, montos ni códigos de auditoría", () => {
    const hash = createHash("sha256").update("x").digest("hex");
    const limpio = [
      { id: "pp-chg-1", hash, prevHash: hash, creadoEn: 1796500000000, monto: 300_000, motivo: "de=reservado;a=pending;reservaLiberada=0" },
      `pa-${hash.slice(0, 40)}`,
      "mockpo_pp-chg-1",
      "Banco de Chile ••• 3217",
      "$1.000.000",
      "wa1.c.AbCdEfGhIjKlMnOpQrSt.0123456789abcdefghijklmnopqrstuvwxyzABCDEFG",
    ];
    expect(buscarDatosSensibles(limpio)).toEqual([]);
  });

  it("respeta los permitidos y nunca devuelve el dato completo", () => {
    expect(tipos(["pyme-0123456789abcdef@demo.kuadrai.test"], { permitidos: ["pyme-0123456789abcdef@demo.kuadrai.test"] })).toEqual([]);
    const [h] = buscarDatosSensibles(["15.432.987-0"]);
    expect(h!.muestra).not.toContain("432.987");
  });

  it("junta los argumentos de los espías de console", () => {
    const espia = { mock: { calls: [["wallet: fallo", "TypeError"], [{ rut: "15.432.987-0" }]] } };
    expect(tipos(llamadasDeConsola([espia]))).toEqual(["rut"]);
  });
});
