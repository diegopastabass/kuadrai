import { describe, expect, it } from "vitest";
import type { SealedBox } from "@kuadrai/shared";
import { crearSealer, KmsNoDisponibleError, SelloInvalidoError } from "./envelope";
import { kekDePrueba, LocalKeyWrapper } from "./local-key-wrapper";
import { aadPara } from "./sealer";

const sealer = crearSealer(new LocalKeyWrapper(kekDePrueba()));
const AAD = aadPara("uid-1", "users/uid-1/contactos/c1");
const PLANO = "12.345.678-5 cuenta 000123";

function alterar(b64: string): string {
  const buf = Buffer.from(b64, "base64");
  buf[0] = (buf[0] ?? 0) ^ 0x01;
  return buf.toString("base64");
}

describe("envelope", () => {
  it("round-trip", async () => {
    const box = await sealer.seal(PLANO, AAD);
    expect(await sealer.open(box, AAD)).toBe(PLANO);
  });

  it("round-trip con texto vacío y unicode", async () => {
    for (const p of ["", "ñandú ✓ $1.000"]) {
      expect(await sealer.open(await sealer.seal(p, AAD), AAD)).toBe(p);
    }
  });

  it("falla con AAD distinta, sin filtrar el contenido", async () => {
    const box = await sealer.seal(PLANO, AAD);
    const err = await sealer.open(box, aadPara("uid-2", "users/uid-1/contactos/c1")).catch((e) => e);
    expect(err).toBeInstanceOf(SelloInvalidoError);
    expect(String(err.message)).not.toContain(PLANO);
  });

  it("falla con tag alterado", async () => {
    const box = await sealer.seal(PLANO, AAD);
    await expect(sealer.open({ ...box, tag: alterar(box.tag) }, AAD)).rejects.toThrow(SelloInvalidoError);
  });

  it("falla con tag truncado", async () => {
    const box = await sealer.seal(PLANO, AAD);
    const corto = Buffer.from(box.tag, "base64").subarray(0, 4).toString("base64");
    await expect(sealer.open({ ...box, tag: corto }, AAD)).rejects.toThrow(SelloInvalidoError);
  });

  it("falla con ct alterado", async () => {
    const box = await sealer.seal(PLANO, AAD);
    await expect(sealer.open({ ...box, ct: alterar(box.ct) }, AAD)).rejects.toThrow(SelloInvalidoError);
  });

  it("falla con DEK envuelta alterada o versión de KEK distinta", async () => {
    const box = await sealer.seal(PLANO, AAD);
    await expect(sealer.open({ ...box, wrappedDek: alterar(box.wrappedDek) }, AAD)).rejects.toThrow(
      SelloInvalidoError,
    );
    await expect(sealer.open({ ...box, kmsKeyVersion: "local/v2" }, AAD)).rejects.toThrow(SelloInvalidoError);
  });

  it("falla con otra KEK", async () => {
    const box = await sealer.seal(PLANO, AAD);
    const otro = crearSealer(new LocalKeyWrapper(new Uint8Array(32).fill(7)));
    await expect(otro.open(box, AAD)).rejects.toThrow(SelloInvalidoError);
  });

  it("rechaza un box que no valida con SealedBoxSchema", async () => {
    const box = await sealer.seal(PLANO, AAD);
    const malo = { ...box, v: 2 } as unknown as SealedBox;
    await expect(sealer.open(malo, AAD)).rejects.toThrow(SelloInvalidoError);
  });

  it("el box guarda kmsKeyVersion y no contiene la DEK ni el texto en claro", async () => {
    let dekVista: Buffer | undefined;
    const base = new LocalKeyWrapper(kekDePrueba());
    const espia = crearSealer({
      keyVersion: base.keyVersion,
      wrap: async (dek) => {
        dekVista = Buffer.from(dek);
        return base.wrap(dek);
      },
      unwrap: (w, v) => base.unwrap(w, v),
    });
    const box = await espia.seal(PLANO, AAD);
    expect(Object.keys(box).sort()).toEqual(["ct", "iv", "kmsKeyVersion", "tag", "v", "wrappedDek"]);
    expect(box.v).toBe(1);
    expect(box.kmsKeyVersion).toBe("local/v1");
    expect(dekVista).toHaveLength(32);
    const dekB64 = dekVista!.toString("base64");
    const dekHex = dekVista!.toString("hex");
    const serial = JSON.stringify(box);
    expect(serial).not.toContain(dekB64);
    expect(serial).not.toContain(dekHex);
    expect(serial).not.toContain(PLANO);
    expect(Buffer.from(box.wrappedDek, "base64").includes(dekVista!)).toBe(false);
    expect(Buffer.from(box.iv, "base64")).toHaveLength(12);
    expect(Buffer.from(box.tag, "base64")).toHaveLength(16);
  });

  it("pone a cero la DEK después de sellar", async () => {
    let ref: Uint8Array | undefined;
    const base = new LocalKeyWrapper(kekDePrueba());
    const espia = crearSealer({
      keyVersion: base.keyVersion,
      wrap: async (dek) => {
        ref = dek;
        return base.wrap(dek);
      },
      unwrap: (w, v) => base.unwrap(w, v),
    });
    await espia.seal(PLANO, AAD);
    expect(ref!.every((b) => b === 0)).toBe(true);
  });

  it("dos seals del mismo texto dan ct, iv y DEK envuelta distintos", async () => {
    const a = await sealer.seal(PLANO, AAD);
    const b = await sealer.seal(PLANO, AAD);
    expect(a.ct).not.toBe(b.ct);
    expect(a.iv).not.toBe(b.iv);
    expect(a.wrappedDek).not.toBe(b.wrappedDek);
  });
});

describe("envelope: endurecimiento", () => {
  it("seal y open rechazan AAD vacía o sin forma uid:ruta", async () => {
    for (const aad of ["", "sin-dos-puntos", ":ruta", "uid:"]) {
      await expect(sealer.seal(PLANO, aad)).rejects.toThrow("AAD inválida");
    }
    const box = await sealer.seal(PLANO, AAD);
    await expect(sealer.open(box, "")).rejects.toThrow("AAD inválida");
  });

  it("los fallos de integridad traen codigo 'integridad' sin cause", async () => {
    const box = await sealer.seal(PLANO, AAD);
    const err = await sealer.open({ ...box, ct: alterar(box.ct) }, AAD).catch((e) => e);
    expect(err).toBeInstanceOf(SelloInvalidoError);
    expect(err.codigo).toBe("integridad");
    expect(err.cause).toBeUndefined();
  });

  it("KmsNoDisponibleError en unwrap o error en wrap da codigo 'kms_no_disponible'", async () => {
    const base = new LocalKeyWrapper(kekDePrueba());
    const box = await sealer.seal(PLANO, AAD);
    const caido = crearSealer({
      keyVersion: base.keyVersion,
      wrap: async () => {
        throw new Error("detalle interno projects/x/keys/y");
      },
      unwrap: async () => {
        throw new KmsNoDisponibleError();
      },
    });
    const e1 = await caido.open(box, AAD).catch((e) => e);
    expect(e1.codigo).toBe("kms_no_disponible");
    const e2 = await caido.seal(PLANO, AAD).catch((e) => e);
    expect(e2).toBeInstanceOf(SelloInvalidoError);
    expect(e2.codigo).toBe("kms_no_disponible");
    expect(e2.message).not.toContain("projects/");
    expect(e2.cause).toBeUndefined();
  });

  it("open pone a cero el arreglo que devuelve unwrap", async () => {
    const base = new LocalKeyWrapper(kekDePrueba());
    let devuelto: Uint8Array | undefined;
    const espia = crearSealer({
      keyVersion: base.keyVersion,
      wrap: (d) => base.wrap(d),
      unwrap: async (w, v) => {
        devuelto = await base.unwrap(w, v);
        return devuelto;
      },
    });
    const box = await espia.seal(PLANO, AAD);
    expect(await espia.open(box, AAD)).toBe(PLANO);
    expect(devuelto!.every((b) => b === 0)).toBe(true);
  });
});
