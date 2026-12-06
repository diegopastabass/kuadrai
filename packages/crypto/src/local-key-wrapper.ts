import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { KeyWrapper } from "./sealer";

const LARGO_KEK = 32;
const LARGO_IV = 12;
const LARGO_TAG = 16;

/** Lanza si el entorno no es de test ni emulador, o si parece GCP real sin emulador. */
function exigirEntornoDePrueba(): void {
  const env = process.env;
  const emulador = Boolean(env.FIRESTORE_EMULATOR_HOST) || env.FUNCTIONS_EMULATOR === "true";
  // RENDER: Render lo define en todos sus servicios (deploy de la demo, ADR-0010).
  const enGcp = Boolean(env.K_SERVICE || env.FUNCTION_TARGET || env.FIREBASE_APP_HOSTING || env.RENDER);
  const enTest = env.NODE_ENV === "test" || Boolean(env.VITEST);
  if (enGcp && !emulador) throw new Error("LocalKeyWrapper no se permite en GCP ni en Render");
  if (!enTest && !emulador) throw new Error("LocalKeyWrapper solo corre en tests o emuladores");
}

/**
 * `KeyWrapper` con una KEK local en memoria (AES-256-GCM, formato `iv|tag|ct`).
 *
 * SOLO para emuladores, tests y CI. NUNCA en producción: ahí se usa `EnvKeyWrapper`
 * (KEK en Secret Manager / variable secreta, ADR-0009; Cloud KMS es el plan de migración).
 * El constructor se niega a correr en GCP
 * sin emulador o fuera de test/emulador. Se importa desde `@kuadrai/crypto/testing`.
 */
export class LocalKeyWrapper implements KeyWrapper {
  readonly keyVersion: string;
  readonly #kek: Buffer;

  constructor(kek: Uint8Array, keyVersion = "local/v1") {
    exigirEntornoDePrueba();
    if (kek.length !== LARGO_KEK) throw new Error("La KEK debe tener 32 bytes");
    this.#kek = Buffer.from(kek);
    this.keyVersion = keyVersion;
  }

  async wrap(dek: Uint8Array): Promise<Uint8Array> {
    const iv = randomBytes(LARGO_IV);
    const cipher = createCipheriv("aes-256-gcm", this.#kek, iv, { authTagLength: LARGO_TAG });
    cipher.setAAD(Buffer.from(this.keyVersion, "utf8"));
    const ct = Buffer.concat([cipher.update(dek), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]);
  }

  async unwrap(wrapped: Uint8Array, keyVersion: string): Promise<Uint8Array> {
    if (keyVersion !== this.keyVersion) throw new Error("Versión de KEK desconocida");
    const buf = Buffer.from(wrapped);
    if (buf.length <= LARGO_IV + LARGO_TAG) throw new Error("DEK envuelta inválida");
    const iv = buf.subarray(0, LARGO_IV);
    const tag = buf.subarray(LARGO_IV, LARGO_IV + LARGO_TAG);
    const ct = buf.subarray(LARGO_IV + LARGO_TAG);
    const decipher = createDecipheriv("aes-256-gcm", this.#kek, iv, { authTagLength: LARGO_TAG });
    decipher.setAAD(Buffer.from(this.keyVersion, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  }
}

/**
 * KEK determinista para tests y seed: sha256 de un string fijo y público.
 * NO es secreta y NO protege nada: solo sirve con datos sintéticos en emuladores/CI.
 */
export function kekDePrueba(): Uint8Array {
  return createHash("sha256").update("kuadrai/kek-de-prueba/no-secreta/v1", "utf8").digest();
}
