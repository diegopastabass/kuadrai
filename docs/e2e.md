# Smoke E2E (T-57)

Un solo flujo con Playwright (`tests/e2e/smoke.spec.ts`): `/api/salud` → login → Inicio → crear un cobro (`E2E smoke <ts>`) → simular el pago si el entorno es demo → `/conciliacion` → cerrar sesión.

- Usa **Microsoft Edge del sistema** (`channel: "msedge"`); no se descargan navegadores.
- **No está en `pnpm verify` ni en CI**: necesita Edge y un server arriba. Se corre a mano.
- Las capturas (`docs/evidence/T-57-*.jpg`) solo se guardan con `E2E_EVIDENCIA=1`. Los artefactos de fallos quedan en `tests/e2e/.resultados/` (ignorado por git).

## Local (emuladores)

```bash
export PATH="/c/Program Files/Microsoft/jdk-21.0.13.103-hotspot/bin:$PATH"
pnpm emulators                       # terminal 1
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  GCLOUD_PROJECT=demo-kuadrai pnpm --filter @kuadrai/seed seed
pnpm dev                             # terminal 2 (puerto 3000)
pnpm e2e                             # terminal 3
E2E_EVIDENCIA=1 pnpm e2e             # además guarda capturas
```

En localhost, sin `E2E_PASSWORD`, usa la clave de demo del emulador (`CLAVE_DEMO_EMULADOR` del seed). Usuario por defecto: `camila@demo.kuadrai.test` (cámbialo con `E2E_EMAIL`).

## Contra la demo en Render

Fuera de localhost la clave es obligatoria (si falta, el test se salta con un aviso). Escríbela sin que quede en el historial (PowerShell):

```powershell
$env:BASE_URL = "https://kuadrai.onrender.com"
$s = Read-Host "Clave E2E" -AsSecureString
$env:E2E_PASSWORD = [System.Net.NetworkCredential]::new("", $s).Password
pnpm e2e
Remove-Item Env:E2E_PASSWORD
```

Render free arranca en frío (~1 min): con `BASE_URL` remota los timeouts son más largos. Si Payku real está configurado no aparece "Simular pago (demo)": el test lo anota y sigue. Ojo: cada corrida crea un cobro `E2E smoke <ts>` en esa cuenta.
