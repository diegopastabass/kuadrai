# ADR-0009 — KEK del cifrado de campos en Secret Manager (demo); Cloud KMS después

- Estado: aceptado · 2026-12-06 · decisión del líder de integración
- Relacionado: ADR-0007 (costo mínimo), ADR-0008 (PayOut sandbox, datos bancarios cifrados), `docs/deploy.md`.

## Contexto
El cifrado de campos es envelope: AES-256-GCM con una DEK aleatoria por campo, envuelta por una KEK (`@kuadrai/crypto`, `KeyWrapper`). En emuladores y tests se usa `LocalKeyWrapper` con una KEK de prueba pública. Fuera del emulador, `obtenerSealer()` fallaba cerrado porque no existía `KmsKeyWrapper`, así que la app no podía desplegarse.

Cloud KMS exige la dependencia `@google-cloud/kms`, crear un keyring y una llave (costo pequeño pero no cero, y recursos que no se pueden borrar del todo) y permisos IAM extra. Para la demo de la hackathon, con datos 100 % sintéticos, eso es más trabajo y más costo del necesario.

## Decisión
Para la demo, la KEK vive en **Secret Manager** (`kuadrai-kek-b64`) y App Hosting la inyecta en runtime como `KUADRAI_KEK_B64`. `EnvKeyWrapper` (`packages/crypto/src/env-key-wrapper.ts`):

- exige 32 bytes en base64 estricto; rechaza otro largo, formato inválido y la KEK de prueba del emulador (comparada en tiempo constante);
- envuelve la DEK con AES-256-GCM (`iv|tag|ct`, AAD = versión), igual que `LocalKeyWrapper`;
- guarda `kmsKeyVersion = "env:v1"`. `unwrap` solo acepta su propia versión: un box `local/*`, `kms:*` u otra versión falla cerrado;
- los errores nunca incluyen el valor.

Los peppers (`KUADRAI_PEPPER_BLIND_INDEX`, `KUADRAI_PEPPER_TOKENS`) ya venían de Secret Manager por variable de entorno y siguen igual.

### Alternativas

| Opción | Costo | Seguridad | Por qué no (ahora) |
|---|---|---|---|
| **KEK en Secret Manager (elegida)** | 0 (cabe en la cuota gratuita) | La KEK está en la memoria del proceso; quien lea las variables del servicio o tenga `secretAccessor` puede descifrar | — |
| Cloud KMS (`KmsKeyWrapper`) | Centavos al mes por llave más operaciones | La KEK nunca sale del KMS; auditoría por uso; rotación nativa | Dependencia nueva, recursos que cuestan y más IAM, sin beneficio real con datos sintéticos |
| Sin cifrado de campos en la demo | 0 | Ninguna | Contradice AGENTS.md y ADR-0008 (datos bancarios cifrados) |

## Consecuencias
- La app despliega sin dependencias nuevas y con costo ~0.
- La KEK está tan protegida como el secreto: acceso de la cuenta de servicio del backend; nadie más con `secretAccessor`, salvo quien corre el seed remoto (`docs/deploy.md` §10), de forma temporal y con aprobación del líder. Ojo: los **Owner** del proyecto (o cualquier rol con `secretmanager.versions.access`) y **quien pueda hacer merge a `main` y lanzar un rollout** (el código desplegado lee `process.env`) equivalen a acceso a la KEK. Se activan los registros de auditoría de lectura de Secret Manager (`docs/deploy.md` §6.1). Se excluyen de Cloud Logging las URLs con tokens (`docs/deploy.md` §6).
- Regenerar la KEK deja ilegibles los campos ya cifrados: no se rota durante la demo.
- **No apto para datos reales.** Antes de datos de personas reales hay que migrar a KMS.

## Plan de migración a Cloud KMS
1. Crear keyring `kuadrai` y llave simétrica `field-kek` en `us-central1`, rotación de 90 días; dar `cloudkms.cryptoKeyEncrypterDecrypter` solo a la cuenta de servicio del backend (fila de costo en ADR-0007).
2. Agregar `KmsKeyWrapper` (con `@google-cloud/kms`, justificada en el commit) con versión `kms:<nombre-de-la-llave>`. Debe rechazar en `unwrap` todo `local/*` y no aceptar `env:*` salvo en el modo de migración.
3. Wrapper compuesto de transición: `wrap` siempre con KMS; `unwrap` despacha por prefijo (`kms:` → KMS, `env:v1` → `EnvKeyWrapper`).
4. Script de re-envoltura: por cada `SealedBox` con `kmsKeyVersion = "env:v1"`, desenvolver la DEK con la KEK de entorno y volver a envolverla con KMS en una transacción (el ciphertext del campo no cambia).
5. Cuando no quede ningún `env:v1`, quitar `EnvKeyWrapper` de `obtenerSealer()`, borrar el secreto `kuadrai-kek-b64` y destruir sus versiones.
