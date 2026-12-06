# Primer deploy: Render (web) + Firebase (Auth y Firestore)

> Decisión: [ADR-0010](adr/0010-render-firebase.md). Reemplaza el hosting de `docs/deploy.md` (App Hosting), que queda como plan B.
> Cada paso que crea recursos, despliega o escribe en producción es **manual y con aprobación del líder** (AGENTS.md). Los valores secretos **nunca** pasan por el chat, un issue, un commit ni un archivo del repo. Payku **solo sandbox**.

## Qué corre dónde

| Pieza | Dónde | Archivo en el repo |
|---|---|---|
| App Next.js (`apps/web`, páginas, Server Actions, webhooks de Payku) | **Render**, servicio web `kuadrai` (free, Ohio) | `render.yaml` |
| Login (Google y correo/contraseña) | **Firebase Authentication** | — |
| Base de datos, reglas e índices | **Firestore** (proyecto `kuadrai`) | `firestore.rules`, `firestore.indexes.json` |
| KEK, peppers, tokens de Payku | Variables secretas de Render + gestor de contraseñas del equipo | `deploy/render/variables.plantilla` (sin valores) |
| Credencial del Admin SDK | Secret File de Render `firebase-admin.json` | — |

Storage y Functions no se usan: el proyecto Firebase puede quedar en **Spark** (gratis).

## Credenciales que hay que juntar

| # | Credencial | Quién la consigue | Dónde se pega |
|---|---|---|---|
| 1 | Config web de Firebase (`apiKey`, `authDomain`, `projectId`, `appId`) | Dueño del proyecto Firebase | Render → `NEXT_PUBLIC_FIREBASE_*` (pública) |
| 2 | JSON de la cuenta de servicio `kuadrai-render` | Dueño del proyecto Firebase | Render → Secret File `firebase-admin.json` |
| 3 | KEK y 2 peppers | Quien despliega, con `generar-secretos.ps1` | Render → `KUADRAI_KEK_B64`, `KUADRAI_PEPPER_*` + gestor de contraseñas |
| 4 | Tokens de Payku **sandbox** (opcional) | Quien tenga la cuenta en des.payku.cl | Render → `PAYKU_PUBLIC_TOKEN`, `PAYKU_PRIVATE_TOKEN` |
| 5 | URL del servicio en Render | Sale al crear el servicio | Render → `KUADRAI_ORIGEN_APP` y Firebase → Dominios autorizados |
| 6 | Contraseña de los usuarios de demo | Gestor de contraseñas (aleatoria, ≥ 12) | Solo en la sesión del seed remoto (§7) |

## 1. Firebase (dueño del proyecto `kuadrai`)

- [ ] Firestore creado (`nam5`). Authentication con **Google** y **Correo/contraseña** habilitados.
- [ ] App web registrada (Configuración del proyecto → Tus apps → Web). Copia `firebaseConfig`: es la credencial 1.
- [ ] Reglas e índices (desde la raíz del repo):

```powershell
.\node_modules\.bin\firebase.cmd login
```

```powershell
.\node_modules\.bin\firebase.cmd deploy --only firestore:rules,firestore:indexes --project prod
```

- [ ] Espera a que el índice `payouts (ownerUid ASC, creadoEn DESC)` quede **habilitado** (Firestore → Índices).

## 2. Cuenta de servicio para Render (credencial 2)

En Google Cloud Console del proyecto `kuadrai` → IAM y administración → **Cuentas de servicio**:

- [ ] Crear `kuadrai-render` ("Admin SDK de la web en Render").
- [ ] Roles, solo estos dos: **Administrador de Firebase Authentication** (`roles/firebaseauth.admin`) y **Usuario de Cloud Datastore** (`roles/datastore.user`).
- [ ] Claves → Agregar clave → JSON. Se descarga un archivo: **no lo copies al repo** (el `.gitignore` igual lo bloquea).
- [ ] Si la consola dice que la creación de claves está bloqueada por una política de la organización, avisa al líder: es una decisión de seguridad del dueño del proyecto, no se desactiva sin consultarlo.

## 3. Servicio en Render

- [ ] Render → **New → Blueprint** → repo `diegopastabass/kuadrai`, rama `main`. Render lee `render.yaml` y pide las variables con `sync: false`.
- [ ] Llena el formulario con `deploy/render/variables.plantilla` como guía:
  - Públicas (`NEXT_PUBLIC_FIREBASE_*`): de la credencial 1.
  - `KUADRAI_ORIGEN_APP`: `https://kuadrai.onrender.com` (si Render asigna otro nombre, corrígelo después del paso 3).
  - KEK y peppers: corre el script y pega cada valor cuando te lo pida.

```powershell
powershell -ExecutionPolicy Bypass -File deploy/render/generar-secretos.ps1
```

  - Tokens de Payku: del panel de **desarrollo** (des.payku.cl). Déjalos vacíos si quieres el mock con "Simular pago (demo)".
- [ ] **Antes del primer deploy**: Environment → **Secret Files** → `firebase-admin.json` con el contenido del JSON del paso 2. Después borra el JSON de tu carpeta de descargas y de la papelera.
- [ ] Revisa que **Auto-Deploy** diga *Off* (viene así de `render.yaml`).
- [ ] Si el servicio se creó a mano (**New → Web Service**) y no desde el Blueprint, Render **no** lee `render.yaml`. En Settings fija: Build Command `pnpm install --frozen-lockfile && pnpm build`, Start Command `pnpm start`, Health Check Path `/api/salud`, Auto-Deploy *Off*; y en Environment agrega `NODE_VERSION=22` y el resto de variables "fijas" de `deploy/render/variables.plantilla`. Síntomas si falta: `Running 'yarn start'` o `Using Node.js version 26`.
- [ ] Anota la URL real del servicio. Si no es `kuadrai.onrender.com`, corrige `KUADRAI_ORIGEN_APP`.

## 4. Conectar Firebase con la URL de Render

- [ ] Firebase → Authentication → Configuración → **Dominios autorizados** → agrega `kuadrai.onrender.com` (o el que asignó Render).
- [ ] Si usan login con Google: en Google Cloud → APIs y servicios → Credenciales → cliente OAuth web, no hace falta agregar nada mientras el `authDomain` siga siendo `kuadrai.firebaseapp.com`.

## 5. URLs de Payku sandbox

La app arma las URLs desde `KUADRAI_ORIGEN_APP` (nunca desde el header `Host`):

| Uso | URL |
|---|---|
| Retorno del pagador | `https://<dominio>/pago/exitoso` |
| Notificación PayIn | `https://<dominio>/api/webhooks/payku?c=<cobro>&t=<firma>` (por cobro) |
| Notificación PayOut | `https://<dominio>/api/payku/payout?t=<firma>` (por payout) |

Si el panel pide una URL fija: `https://<dominio>/api/webhooks/payku`.

## 6. Primer deploy (con aprobación del líder)

- [ ] `pnpm verify` verde en `main` y tag `demo-v0`:

```powershell
git tag demo-v0; git push origin demo-v0
```

- [ ] Render → kuadrai → **Manual Deploy → Deploy latest commit** (o el commit del tag).
- [ ] Prueba de humo:
  - `https://<dominio>/api/salud` responde `{"ok":true}`.
  - **Proxies (`KUADRAI_PROXY_HOPS`)**: abre dos veces un link `/confirmar/...` desde redes distintas (wifi y datos del celular) y revisa que el límite de intentos no las cuente juntas. Si todas las IP caen en la misma cuenta, subir a 2; avisar al carril B antes de cambiarlo, porque un valor alto en exceso permite inventar la IP.
  - Login, `/dashboard`, crear un cobro, pagarlo (tarjeta de prueba de Payku o "Simular pago"), ver la conciliación.
- [ ] Si algo falla, el log de Render dice el motivo sin el valor: `KUADRAI_KEK_B64 inválida: <motivo>`, `KUADRAI_PEPPER_* no configurado`, o un error de credenciales del Admin SDK (revisar el Secret File y los roles del paso 2).

## 7. Datos de demo (seed remoto)

Igual que `docs/deploy.md` §10, con una diferencia: la KEK y los peppers ya no se leen de Secret Manager sino del **gestor de contraseñas**, ocultos:

```powershell
Remove-Item Env:FIRESTORE_EMULATOR_HOST, Env:FIREBASE_AUTH_EMULATOR_HOST, Env:FIREBASE_STORAGE_EMULATOR_HOST, Env:FIREBASE_EMULATOR_HUB, Env:GCLOUD_PROJECT -ErrorAction SilentlyContinue
foreach ($n in "KUADRAI_KEK_B64", "KUADRAI_PEPPER_BLIND_INDEX", "KUADRAI_PEPPER_TOKENS", "KUADRAI_DEMO_PASSWORD") {
  $s = Read-Host -AsSecureString $n
  Set-Item "Env:$n" ([System.Net.NetworkCredential]::new("", $s).Password)
}
Remove-Variable s
```

Luego `gcloud auth application-default login` y los comandos de simulación y carga de `docs/deploy.md` §10.3, y la limpieza de §10.4. Usa una PowerShell dedicada y ciérrala al terminar.

## 8. Qué queda en mock

Igual que `docs/deploy.md` §8: `KUADRAI_DEMO=1` activa el modo demo en la nube (Render cuenta como nube por `RENDER=true`). Registro de perfiles cerrado, SII mock, finanzas abiertas mock, WhatsApp solo simulador, PayOut solo con tokens sandbox.

## 9. Costos y límites

| Servicio | Plan | Costo | Ojo |
|---|---|---|---|
| Render web | free | 0 | Duerme tras 15 min sin tráfico (arranque ~1 min); 512 MB; 750 h/mes |
| Firebase | Spark | 0 | 50 000 lecturas y 20 000 escrituras al día en Firestore |

Para el día de la presentación conviene abrir la URL un par de minutos antes para despertarla. Pasar a Render Starter (US$7/mes) evita que duerma, pero es un gasto: **requiere aprobación**.

## 10. Al terminar la hackathon

- [ ] Borrar la clave JSON de `kuadrai-render` (o la cuenta de servicio entera).
- [ ] Suspender o borrar el servicio en Render.
- [ ] Rotar la contraseña de demo o borrar los usuarios `seed-*`.
