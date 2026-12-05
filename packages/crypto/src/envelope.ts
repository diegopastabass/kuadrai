import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { SealedBoxSchema, type SealedBox } from "@kuadrai/shared";
import type { FieldSealer, KeyWrapper } from "./sealer";

const ALGORITMO = "aes-256-gcm";
const LARGO_DEK = 32;
const LARGO_IV = 12;
const LARGO_TAG = 16;

export type CodigoSello = "integridad" | "kms_no_disponible";

/**
 * Error genérico del sellado: nunca incluye texto plano, AAD, `cause` ni el mensaje original
 * del fallo. Solo expone un `codigo` para decidir si reintentar.
 */
export class SelloInvalidoError extends Error {
  readonly codigo: CodigoSello;
  constructor(codigo: CodigoSello) {
    super(codigo === "integridad" ? "No se pudo abrir el campo cifrado" : "Servicio de llaves no disponible");
    this.name = "SelloInvalidoError";
    this.codigo = codigo;
  }
}

/**
 * Lo lanza un `KeyWrapper` cuando el servicio de llaves (KMS) no responde. Cualquier otro error
 * de `unwrap` se trata como fallo de integridad.
 */
export class KmsNoDisponibleError extends Error {
  constructor() {
    super("KMS no disponible");
    this.name = "KmsNoDisponibleError";
  }
}

/** Exige AAD con forma `uid:ruta`, ambas partes no vacías (ver `aadPara`). */
function validarAad(aad: string): void {
  const i = aad.indexOf(":");
  if (i <= 0 || i === aad.length - 1) throw new Error("AAD inválida: se espera uid:ruta");
}

/**
 * Envelope encryption (design.md "Cifrado"): AES-256-GCM con una DEK aleatoria de 32 bytes
 * por registro y un IV de 12 bytes por cifrado. La DEK se envuelve con `wrapper` y se pone
 * a cero después de usarla; el box nunca contiene la DEK en claro.
 */
export function crearSealer(wrapper: KeyWrapper): FieldSealer {
  return {
    async seal(plain: string, aad: string): Promise<SealedBox> {
      validarAad(aad);
      const dek = randomBytes(LARGO_DEK);
      try {
        const iv = randomBytes(LARGO_IV);
        const cipher = createCipheriv(ALGORITMO, dek, iv, { authTagLength: LARGO_TAG });
        cipher.setAAD(Buffer.from(aad, "utf8"));
        const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
        const tag = cipher.getAuthTag();
        let wrappedDek: Uint8Array;
        try {
          wrappedDek = await wrapper.wrap(dek);
        } catch {
          throw new SelloInvalidoError("kms_no_disponible");
        }
        return {
          v: 1,
          ct: ct.toString("base64"),
          iv: iv.toString("base64"),
          tag: tag.toString("base64"),
          wrappedDek: Buffer.from(wrappedDek).toString("base64"),
          kmsKeyVersion: wrapper.keyVersion,
        };
      } finally {
        dek.fill(0);
      }
    },

    async open(box: SealedBox, aad: string): Promise<string> {
      validarAad(aad);
      const parsed = SealedBoxSchema.safeParse(box);
      if (!parsed.success) throw new SelloInvalidoError("integridad");
      const b = parsed.data;
      const iv = Buffer.from(b.iv, "base64");
      const tag = Buffer.from(b.tag, "base64");
      if (iv.length !== LARGO_IV || tag.length !== LARGO_TAG) throw new SelloInvalidoError("integridad");

      let dek: Uint8Array;
      try {
        dek = await wrapper.unwrap(Buffer.from(b.wrappedDek, "base64"), b.kmsKeyVersion);
      } catch (e) {
        throw new SelloInvalidoError(e instanceof KmsNoDisponibleError ? "kms_no_disponible" : "integridad");
      }
      try {
        if (dek.length !== LARGO_DEK) throw new SelloInvalidoError("integridad");
        const decipher = createDecipheriv(ALGORITMO, dek, iv, { authTagLength: LARGO_TAG });
        decipher.setAAD(Buffer.from(aad, "utf8"));
        decipher.setAuthTag(tag);
        const out = Buffer.concat([decipher.update(Buffer.from(b.ct, "base64")), decipher.final()]);
        return out.toString("utf8");
      } catch {
        throw new SelloInvalidoError("integridad");
      } finally {
        // Se usa el arreglo devuelto por `unwrap` sin copiarlo, así que esto lo pone a cero.
        dek.fill(0);
      }
    },
  };
}
