import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";
import { kekDePrueba } from "./local-key-wrapper";
import type { KeyWrapper } from "./sealer";

const LARGO_KEK = 32;
const LARGO_IV = 12;
const LARGO_TAG = 16;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Variable de entorno con la KEK (32 bytes en base64). La inyecta App Hosting desde Secret Manager. */
export const VARIABLE_KEK = "KUADRAI_KEK_B64";
/** Versión que se guarda en `kmsKeyVersion`. Distinta de `local/*` y de la futura `kms/*` (ADR-0009). */
export const VERSION_KEK_ENV = "env:v1";

/** Error de configuración de la KEK. El mensaje nunca incluye el valor leído. */
export class KekInvalidaError extends Error {
  constructor(motivo: "ausente" | "formato" | "largo" | "demo") {
    super(`${VARIABLE_KEK} inválida: ${motivo}`);
    this.name = "KekInvalidaError";
  }
}

/** Decodifica la KEK en base64 estricto (sin espacios ni caracteres fuera del alfabeto). */
function decodificarKek(valor: string | undefined): Buffer {
  const crudo = valor?.trim();
  if (!crudo) throw new KekInvalidaError("ausente");
  if (!BASE64.test(crudo) || crudo.length % 4 !== 0) throw new KekInvalidaError("formato");
  const kek = Buffer.from(crudo, "base64");
  if (kek.length !== LARGO_KEK) {
    kek.fill(0);
    throw new KekInvalidaError("largo");
  }
  // La KEK de prueba es pública (sha256 de un string del repo): nunca se acepta fuera de los
  // emuladores. Comparación en tiempo constante.
  const demo = Buffer.from(kekDePrueba());
  // Buffers directo (mismo largo ya validado): sin crear un string con la KEK.
  const esDemo = demo.length === kek.length && timingSafeEqual(kek, demo);
  demo.fill(0);
  if (esDemo) {
    kek.fill(0);
    throw new KekInvalidaError("demo");
  }
  return kek;
}

/**
 * `KeyWrapper` con la KEK en una variable de entorno (Secret Manager → App Hosting).
 * Decisión y plan de migración a Cloud KMS: docs/adr/0009-kek-secret-manager.md.
 *
 * - KEK de 32 bytes en base64 (`KUADRAI_KEK_B64`); rechaza otro largo y la KEK de prueba.
 * - AES-256-GCM con formato `iv|tag|ct` y AAD = versión, como `LocalKeyWrapper`.
 * - `unwrap` solo acepta su propia versión (`env:v1`): un box de `local/*` o de otra
 *   versión falla cerrado (lo traduce a "integridad" el sellador).
 */
export class EnvKeyWrapper implements KeyWrapper {
  readonly keyVersion = VERSION_KEK_ENV;
  readonly #kek: Buffer;

  constructor(env: Readonly<Record<string, string | undefined>>) {
    this.#kek = decodificarKek(env[VARIABLE_KEK]);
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
