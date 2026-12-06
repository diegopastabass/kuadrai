import type { SealedBox } from "@kuadrai/shared";

/**
 * Contrato de cifrado a nivel de campo (ADR-0003, design.md "Cifrado").
 * Envelope encryption: AES-256-GCM con DEK por registro, DEK envuelta por una KEK.
 * AAD = `${uid}:${rutaDelDocumento}` (ver `aadPara`). Nunca se guarda la DEK en claro.
 */
export interface FieldSealer {
  seal(plain: string, aad: string): Promise<SealedBox>;
  open(box: SealedBox, aad: string): Promise<string>;
}

/**
 * Envuelve y desenvuelve DEKs. Implementaciones:
 * - `LocalKeyWrapper`: KEK de prueba en memoria (emuladores, tests, CI). Nunca en producción.
 * - `EnvKeyWrapper`: KEK en una variable secreta (producción, ADR-0009).
 * - Cloud KMS: plan de migración del ADR-0009 (aún no implementado).
 */
export interface KeyWrapper {
  /** Identificador de la versión de KEK usada (se guarda en `kmsKeyVersion`). */
  readonly keyVersion: string;
  wrap(dek: Uint8Array): Promise<Uint8Array>;
  unwrap(wrapped: Uint8Array, keyVersion: string): Promise<Uint8Array>;
}

/** AAD canónica: liga el ciphertext al dueño y al documento (un ciphertext copiado no descifra). */
export function aadPara(uid: string, rutaDoc: string): string {
  return `${uid}:${rutaDoc}`;
}
