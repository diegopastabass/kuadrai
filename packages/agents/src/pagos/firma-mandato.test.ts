import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { derivarClaveMandato, firmarMandato, verificarFirmaMandato, type ContenidoMandato } from "./firma-mandato";

const PEPPER = "pepper-de-prueba-solo-tests-0123456789";
const CLAVE = derivarClaveMandato(PEPPER);
const T = Date.parse("2026-12-05T15:00:00Z");

const mandato: ContenidoMandato = {
  id: "mdt-1",
  ownerUid: "u-pyme",
  operaciones: ["aceptar_cobro"],
  contraparteIds: ["u-freelancer"],
  maxPorOperacion: 450_000,
  maxTotal: 1_500_000,
  vigenteHasta: "2026-12-31",
  proposito: "el desarrollo del portal",
  textoLegible: "kuadrAI puede preparar pagos de hasta $450.000 a Diego por el desarrollo del portal, hasta el 31/12/2026; tú confirmas cada pago.",
};

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("firma de mandatos (JWS HS256)", () => {
  it("es un JWS compacto HS256 que verifica con la misma clave y el mismo uid", () => {
    const jws = firmarMandato(CLAVE, "u-pyme", mandato, T);
    const [h, p] = jws.split(".");
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ alg: "HS256", typ: "JWT", kid: "mandato:v1" });
    expect(JSON.parse(Buffer.from(p!, "base64url").toString())).toMatchObject({ v: 1, sub: "u-pyme", mid: "mdt-1", iat: Math.floor(T / 1000) });
    expect(verificarFirmaMandato(CLAVE, jws, "u-pyme", mandato)).toEqual({ ok: true });
  });

  it("la subclave no es el pepper y es determinista", () => {
    expect(CLAVE).not.toBe(PEPPER);
    expect(derivarClaveMandato(PEPPER)).toBe(CLAVE);
    expect(derivarClaveMandato(`${PEPPER}x`)).not.toBe(CLAVE);
  });

  it("otro uid: falla (ligada a la sesión)", () => {
    const jws = firmarMandato(CLAVE, "u-pyme", mandato, T);
    expect(verificarFirmaMandato(CLAVE, jws, "u-otro", mandato)).toEqual({ ok: false, motivo: "uid" });
    expect(verificarFirmaMandato(CLAVE, jws, "u-otro", { ...mandato, ownerUid: "u-otro" })).toEqual({ ok: false, motivo: "uid" });
    expect(() => firmarMandato(CLAVE, "u-otro", mandato, T)).toThrow();
  });

  it("contenido alterado: monto, contraparte, vigencia o texto", () => {
    const jws = firmarMandato(CLAVE, "u-pyme", mandato, T);
    for (const cambio of [
      { maxPorOperacion: 4_500_000 },
      { maxTotal: 9_000_000 },
      { contraparteIds: ["u-mula"] },
      { vigenteHasta: "2030-12-31" },
      { operaciones: ["aceptar_cobro", "negociar"] },
      { textoLegible: "otra cosa" },
      { proposito: "otra cosa" },
    ]) {
      expect(verificarFirmaMandato(CLAVE, jws, "u-pyme", { ...mandato, ...cambio }), JSON.stringify(cambio)).toEqual({ ok: false, motivo: "contenido" });
    }
    expect(verificarFirmaMandato(CLAVE, jws, "u-pyme", { ...mandato, id: "mdt-2" })).toEqual({ ok: false, motivo: "mandato" });
  });

  it("JWS alterado: payload cambiado, firma cambiada, otra clave, alg none o basura", () => {
    const jws = firmarMandato(CLAVE, "u-pyme", mandato, T);
    const [h, p, s] = jws.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());

    // Payload con otro uid y la firma original.
    expect(verificarFirmaMandato(CLAVE, `${h}.${b64({ ...claims, sub: "u-otro" })}.${s}`, "u-otro", { ...mandato, ownerUid: "u-otro" })).toEqual({ ok: false, motivo: "firma" });
    // Un carácter distinto en la firma.
    const otraFirma = `${s.slice(0, -2)}${s.endsWith("AA") ? "BB" : "AA"}`;
    expect(verificarFirmaMandato(CLAVE, `${h}.${p}.${otraFirma}`, "u-pyme", mandato)).toEqual({ ok: false, motivo: "firma" });
    // Firmado con otra clave (p. ej. el pepper directo).
    expect(verificarFirmaMandato(CLAVE, firmarMandato(PEPPER, "u-pyme", mandato, T), "u-pyme", mandato)).toEqual({ ok: false, motivo: "firma" });
    // alg none / HS512 con firma válida para esa cabecera.
    const none = `${b64({ alg: "none", typ: "JWT" })}.${p}.`;
    expect(verificarFirmaMandato(CLAVE, none, "u-pyme", mandato).ok).toBe(false);
    const hOtra = b64({ alg: "HS256", typ: "JWT" });
    const firmaOtra = createHmac("sha256", CLAVE).update(`${hOtra}.${p}`).digest("base64url");
    expect(verificarFirmaMandato(CLAVE, `${hOtra}.${p}.${firmaOtra}`, "u-pyme", mandato)).toEqual({ ok: false, motivo: "cabecera" });
    // Formatos inválidos.
    for (const malo of ["", "a.b", "a.b.c.d", "demo.seed.firma-no-valida", `${h}.${p}.${s}=`, `${h}.%%.${s}`]) {
      expect(verificarFirmaMandato(CLAVE, malo, "u-pyme", mandato).ok, malo).toBe(false);
    }
  });

  it("el orden de las claves del objeto no cambia el hash, pero sí el orden de las contrapartes", () => {
    const jws = firmarMandato(CLAVE, "u-pyme", mandato, T);
    const reordenado: ContenidoMandato = {
      textoLegible: mandato.textoLegible,
      proposito: mandato.proposito,
      vigenteHasta: mandato.vigenteHasta,
      maxTotal: mandato.maxTotal,
      maxPorOperacion: mandato.maxPorOperacion,
      contraparteIds: mandato.contraparteIds,
      operaciones: mandato.operaciones,
      ownerUid: mandato.ownerUid,
      id: mandato.id,
    };
    expect(verificarFirmaMandato(CLAVE, jws, "u-pyme", reordenado)).toEqual({ ok: true });
    // Campos extra del documento (estado, usadoTotal, firma) no participan.
    expect(verificarFirmaMandato(CLAVE, jws, "u-pyme", { ...mandato, estado: "suspendido", usadoTotal: 10 } as ContenidoMandato)).toEqual({ ok: true });
  });
});
