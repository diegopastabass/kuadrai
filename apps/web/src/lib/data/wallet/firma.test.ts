/** Firma humana de la wallet (T-44c): JWS HS256 de 5 minutos ligado a uid, pago, monto y destino. */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { derivarClaveMandato } from "@kuadrai/agents";
import { derivarClaveWallet, destinoHash, emitirFirmaWallet, hashFirma, VIDA_FIRMA_WALLET_MS, verificarFirmaWallet } from "./firma";

const PEPPER = "pepper-tokens-de-prueba-para-wallet-0123456789";
const CLAVE = derivarClaveWallet(PEPPER);
const T0 = Date.parse("2026-12-05T15:00:00Z");
const DH = destinoHash("pa-1", "a".repeat(64), "b".repeat(64));
const DATOS = { uid: "u-pyme", ppId: "pp-chg-1", monto: 2000, destinoHash: DH };

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("firma de wallet", () => {
  it("ida y vuelta: claims con uid, pago, monto, destino, jti, iat y exp a 5 minutos", () => {
    const { firma, claims, expiraEn } = emitirFirmaWallet(CLAVE, DATOS, T0);
    expect(claims).toMatchObject({ v: 1, uid: "u-pyme", ppId: "pp-chg-1", monto: 2000, dh: DH, iat: T0 / 1000, exp: T0 / 1000 + 300 });
    expect(claims.jti).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(expiraEn).toBe(T0 + VIDA_FIRMA_WALLET_MS);
    expect(verificarFirmaWallet(CLAVE, firma, "u-pyme", T0 + 60_000)).toEqual({ ok: true, claims });
  });

  it("cada emisión trae un jti distinto", () => {
    const a = emitirFirmaWallet(CLAVE, DATOS, T0).claims.jti;
    const b = emitirFirmaWallet(CLAVE, DATOS, T0).claims.jti;
    expect(a).not.toBe(b);
  });

  it("vencida a los 5 minutos exactos y emitida en el futuro", () => {
    const { firma } = emitirFirmaWallet(CLAVE, DATOS, T0);
    expect(verificarFirmaWallet(CLAVE, firma, "u-pyme", T0 + VIDA_FIRMA_WALLET_MS - 1000).ok).toBe(true);
    expect(verificarFirmaWallet(CLAVE, firma, "u-pyme", T0 + VIDA_FIRMA_WALLET_MS)).toEqual({ ok: false, motivo: "vencida" });
    expect(verificarFirmaWallet(CLAVE, firma, "u-pyme", T0 - 120_000)).toEqual({ ok: false, motivo: "vencida" });
  });

  it("T-44d: exige base64url canónico (una variante con bits de relleno cambiados decodifica igual pero no vale)", () => {
    const { firma } = emitirFirmaWallet(CLAVE, DATOS, T0);
    const [h, p, s] = firma.split(".") as [string, string, string];
    const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    // 32 bytes → 43 caracteres: el último lleva 2 bits de relleno. Cambiar el bit bajo no cambia los bytes.
    const ultimo = ALFABETO.indexOf(s.at(-1)!);
    const variante = `${s.slice(0, -1)}${ALFABETO[ultimo ^ 1]}`;
    expect(Buffer.from(variante, "base64url").equals(Buffer.from(s, "base64url"))).toBe(true);
    expect(verificarFirmaWallet(CLAVE, `${h}.${p}.${variante}`, "u-pyme", T0)).toEqual({ ok: false, motivo: "formato" });
    // El payload también: con "=" o con un carácter de más que se descarta al decodificar.
    expect(verificarFirmaWallet(CLAVE, `${h}.${p}A.${s}`, "u-pyme", T0).ok).toBe(false);
    expect(verificarFirmaWallet(CLAVE, firma, "u-pyme", T0).ok).toBe(true);
  });

  it("de otro uid", () => {
    const { firma } = emitirFirmaWallet(CLAVE, DATOS, T0);
    expect(verificarFirmaWallet(CLAVE, firma, "u-otro", T0)).toEqual({ ok: false, motivo: "uid" });
  });

  it("alterada: monto, destino o uid cambiados en el payload no pasan la firma", () => {
    const { firma, claims } = emitirFirmaWallet(CLAVE, DATOS, T0);
    const [h, , s] = firma.split(".");
    for (const cambio of [{ monto: 1 }, { dh: "c".repeat(64) }, { uid: "u-otro" }, { exp: claims.exp + 3600 }]) {
      const alterada = `${h}.${b64({ ...claims, ...cambio })}.${s}`;
      expect(verificarFirmaWallet(CLAVE, alterada, "u-pyme", T0)).toEqual({ ok: false, motivo: "firma" });
    }
  });

  it("otra clave (p. ej. la de mandatos con el mismo pepper) no sirve", () => {
    const { firma } = emitirFirmaWallet(derivarClaveMandato(PEPPER), DATOS, T0);
    expect(verificarFirmaWallet(CLAVE, firma, "u-pyme", T0)).toEqual({ ok: false, motivo: "firma" });
    expect(derivarClaveWallet(PEPPER)).not.toBe(derivarClaveMandato(PEPPER));
  });

  it("cabecera distinta (alg none) o formato raro: falla cerrado", () => {
    const { firma, claims } = emitirFirmaWallet(CLAVE, DATOS, T0);
    const [, p, s] = firma.split(".");
    expect(verificarFirmaWallet(CLAVE, `${b64({ alg: "none", typ: "JWT" })}.${p}.`, "u-pyme", T0).ok).toBe(false);
    expect(verificarFirmaWallet(CLAVE, `${b64({ alg: "HS512", typ: "JWT", kid: "wallet:v1" })}.${p}.${s}`, "u-pyme", T0)).toEqual({ ok: false, motivo: "cabecera" });
    for (const raro of ["", "a.b", "a.b.c.d", "a.b.c!", 42, null, undefined, "x".repeat(3000)]) {
      expect(verificarFirmaWallet(CLAVE, raro, "u-pyme", T0)).toMatchObject({ ok: false });
    }
    // Vida mayor a 5 minutos, aunque esté bien firmada, no vale.
    const larga = { ...claims, exp: claims.iat + 3600 };
    const h = firma.split(".")[0]!;
    const entrada = `${h}.${b64(larga)}`;
    const mac = createHmac("sha256", CLAVE).update(entrada).digest("base64url");
    expect(verificarFirmaWallet(CLAVE, `${entrada}.${mac}`, "u-pyme", T0)).toEqual({ ok: false, motivo: "formato" });
  });

  it("no emite con datos inválidos y el hash de la firma no es la firma", () => {
    expect(() => emitirFirmaWallet(CLAVE, { ...DATOS, monto: 10.5 }, T0)).toThrow();
    expect(() => emitirFirmaWallet(CLAVE, { ...DATOS, monto: 0 }, T0)).toThrow();
    expect(() => emitirFirmaWallet(CLAVE, { ...DATOS, ppId: "pp/../x" }, T0)).toThrow();
    expect(() => emitirFirmaWallet(CLAVE, { ...DATOS, destinoHash: "x" }, T0)).toThrow();
    expect(() => derivarClaveWallet("corto")).toThrow();
    const { firma } = emitirFirmaWallet(CLAVE, DATOS, T0);
    expect(hashFirma(firma)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashFirma(firma)).not.toContain(firma.slice(0, 10));
  });

  it("el destino cambia con la cuenta, el número o el titular", () => {
    const base = destinoHash("pa-1", "a".repeat(64), "b".repeat(64));
    expect(destinoHash("pa-2", "a".repeat(64), "b".repeat(64))).not.toBe(base);
    expect(destinoHash("pa-1", "c".repeat(64), "b".repeat(64))).not.toBe(base);
    expect(destinoHash("pa-1", "a".repeat(64), "c".repeat(64))).not.toBe(base);
  });
});
