# Deploy de la demo en Firebase App Hosting (T-49)

> **Reemplazado por [`docs/deploy-render.md`](deploy-render.md) (ADR-0010):** la web corre en Render y Firebase queda para Auth y Firestore. Esta guía queda como plan B. Las secciones 5, 8 y 10 siguen valiendo y la guía de Render las referencia.

> Para quien tiene acceso al proyecto real `kuadrai` en GCP. Cada paso que crea recursos o despliega es **manual y con aprobación del líder** (AGENTS.md). Costos: ADR-0007. KEK en Secret Manager: [ADR-0009](adr/0009-kek-secret-manager.md).
>
> Reglas: los valores de los secretos **nunca** pasan por el chat, un issue, un commit ni un archivo del repo. Se generan y se suben desde tu PowerShell. Payku **solo sandbox**.

## 0. Requisitos

- [ ] Proyecto `kuadrai` en plan **Blaze** vinculado a la prueba gratuita, con presupuesto de US$10 y alertas al 50/90/100 % (`docs/setup-gcp.md` §1-2).
- [ ] Firestore creado (`nam5` o `us-central1`). Authentication con Google y Correo/contraseña.
- [ ] Una **app web** de Firebase registrada en el proyecto (Configuración del proyecto → Tus apps → Web). App Hosting la usa para inyectar la config pública.
- [ ] CLI con sesión: `.\node_modules\.bin\firebase.cmd login` y, desde la raíz del repo, el alias `prod` ya existe en `.firebaserc` (`kuadrai`).

En los comandos de abajo, `$fb` es la CLI del repo:

```powershell
$fb = ".\node_modules\.bin\firebase.cmd"
```

## 1. Backend de App Hosting

- [ ] Firebase → App Hosting → **Crear backend**: GitHub `diegopastabass/kuadrai`, rama `main`, **directorio raíz `apps/web`**, región `us-central1`, asociar la app web del paso 0.
- [ ] **Desactivar los rollouts automáticos** (Configuración del backend → Implementación).
- [ ] No lanzar el primer rollout todavía. Anotar el **dominio** que asigna (`https://<backend>--kuadrai.us-central1.hosted.app`) y el **id del backend**.

`apps/web/apphosting.yaml` ya trae `runConfig` (0 a 1 instancia, 1 vCPU, 512 MiB) y las variables. **No lleva `NEXT_PUBLIC_*`**: en el build, App Hosting inyecta `FIREBASE_WEBAPP_CONFIG` (config web pública de la app asociada) y `FIREBASE_CONFIG`. `next.config.ts` expone `FIREBASE_WEBAPP_CONFIG` al navegador y `lib/firebase/client.ts` la lee si no hay `NEXT_PUBLIC_FIREBASE_*`. El Admin SDK usa `FIREBASE_CONFIG` y las credenciales de la cuenta de servicio del backend (ADC).

## 2. Secretos en Secret Manager

Son cinco secretos. Los nombres ya están referenciados en `apps/web/apphosting.yaml`:

| Secreto (Secret Manager) | Variable en runtime | Contenido |
|---|---|---|
| `kuadrai-kek-b64` | `KUADRAI_KEK_B64` | 32 bytes aleatorios en base64 (KEK del cifrado de campos) |
| `kuadrai-pepper-blind-index` | `KUADRAI_PEPPER_BLIND_INDEX` | 32 bytes aleatorios en base64 |
| `kuadrai-pepper-tokens` | `KUADRAI_PEPPER_TOKENS` | 32 bytes aleatorios en base64, distinto del anterior |
| `payku-public-token` | `PAYKU_PUBLIC_TOKEN` | Token público del **sandbox** de Payku (des.payku.cl) |
| `payku-private-token` | `PAYKU_PRIVATE_TOKEN` | Token privado del **sandbox** de Payku |

### 2.1 KEK y peppers aleatorios (sin que el valor se vea)

Pega esto en PowerShell, desde la raíz del repo. Genera cada valor con el generador criptográfico de .NET, lo escribe en un archivo temporal sin salto de línea, lo sube con `--data-file` y borra el archivo. El valor no se imprime en pantalla.

```powershell
$fb = ".\node_modules\.bin\firebase.cmd"
function Set-SecretoAleatorio([string]$nombre) {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes); $rng.Dispose()
  $tmp = Join-Path $env:TEMP ([guid]::NewGuid().ToString() + ".bin")
  try {
    [System.IO.File]::WriteAllText($tmp, [Convert]::ToBase64String($bytes))
    & $fb apphosting:secrets:set $nombre --data-file $tmp --project prod
  } finally {
    [Array]::Clear($bytes, 0, $bytes.Length)
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  }
}
Set-SecretoAleatorio "kuadrai-kek-b64"
Set-SecretoAleatorio "kuadrai-pepper-blind-index"
Set-SecretoAleatorio "kuadrai-pepper-tokens"
```

- Si la CLI pregunta si dar acceso al backend, responde **sí**. Si no pregunta: `& $fb apphosting:secrets:grantaccess kuadrai-kek-b64,kuadrai-pepper-blind-index,kuadrai-pepper-tokens --backend <id-backend> --project prod`.
- Si pregunta si agregar el secreto a `apphosting.yaml`, responde **no** (ya está).
- **No** reutilices la KEK ni los peppers de otro entorno, y **no** los regeneres después de cargar datos: con otra KEK los campos cifrados ya no abren, y con otro pepper los blind index y los links de confirmación dejan de calzar. La app rechaza la KEK y los peppers de prueba del emulador.

### 2.2 Tokens de Payku sandbox

En el panel de **desarrollo** de Payku (`https://des.payku.cl`) copia los tokens y córrelos uno por uno (la CLI pide el valor de forma interactiva; pégalo ahí, no en un chat):

```powershell
& $fb apphosting:secrets:set payku-public-token --project prod
& $fb apphosting:secrets:set payku-private-token --project prod
& $fb apphosting:secrets:grantaccess payku-public-token,payku-private-token --backend <id-backend> --project prod
```

Nunca tokens de producción. `PAYKU_ENV=development` y `KUADRAI_PAYOUT_SANDBOX=1` ya van en `apphosting.yaml`; `PAYKU_PERMITIR_PRODUCCION` no se define.

## 3. Origen público de la app

- [ ] En `apps/web/apphosting.yaml`, descomenta `KUADRAI_ORIGEN_APP` con el dominio del paso 1 (no es secreto; commit chico aparte). Se usa para el chequeo de `Origin` de `/api/session` y para armar las URLs que se le pasan a Payku. Sin esa variable, los cobros y los payouts fallan cerrado en la plataforma.
- [ ] Authentication → Configuración → **Dominios autorizados**: agrega el dominio de App Hosting.

## 4. Reglas e índices de Firestore y Storage

```powershell
& $fb deploy --only firestore:rules,firestore:indexes,storage --project prod
```

- [ ] Esperar a que el índice `payouts (ownerUid ASC, creadoEn DESC)` quede **habilitado** (Firestore → Índices). Lo usa el tope diario del wallet. Mientras se construye, preparar un pago con wallet falla cerrado.

## 5. URLs de Payku sandbox

La app arma las URLs desde `KUADRAI_ORIGEN_APP` (nunca desde el header `Host`):

| Uso | URL |
|---|---|
| Retorno del pagador (PayIn, `urlreturn`) | `https://<dominio>/pago/exitoso` |
| Notificación de PayIn (`urlnotify`) | `https://<dominio>/api/webhooks/payku?c=<cobro>&t=<firma>` (la arma la app por cobro) |
| Notificación de PayOut (`url_notify`) | `https://<dominio>/api/payku/payout?t=<firma>` (la arma la app por payout) |

Si el panel de desarrollo de Payku pide una URL de notificación fija, usa `https://<dominio>/api/webhooks/payku`. El webhook nunca basta: la app siempre reconsulta la transacción.

## 6. Exclusión en Cloud Logging (tokens en la URL)

Cloud Run registra la URL completa de cada request. Tres rutas llevan un token o una firma en la URL: el link público `/confirmar/<token>` y las notificaciones de Payku (`t=`). Antes del primer rollout:

- [ ] Logging → **Enrutador de registros** → sink `_Default` → Editar → **Agregar exclusión**, nombre `kuadrai-tokens-en-url`, filtro:

```
(resource.type="cloud_run_revision" OR resource.type="http_load_balancer")
AND (httpRequest.requestUrl:"/confirmar/" OR httpRequest.requestUrl:"/api/webhooks/payku" OR httpRequest.requestUrl:"/api/payku/payout")
```

Además baja el costo de logs. Los logs de la app no llevan datos personales (AGENTS.md); la exclusión cubre los logs de request que agrega la plataforma.

### 6.1 Rastro de quién lee los secretos

Los registros de auditoría de **lectura de datos** de Secret Manager vienen apagados. Actívalos (gratis a este volumen) para saber quién accede a la KEK y los peppers:

- [ ] IAM y administración → **Registros de auditoría** → *Secret Manager API* → marcar **Lectura de datos** → Guardar.
- [ ] IAM → revisar quién tiene **Propietario** (Owner) del proyecto: ese rol puede leer cualquier secreto. Déjalo en el mínimo de personas.

## 7. Primer rollout (con aprobación del líder)

- [ ] Tag `demo-v0` en `main` con `pnpm verify` verde.
- [ ] App Hosting → backend → **Crear rollout** desde el tag o el commit.
- [ ] Prueba de humo: login, `/dashboard`, crear un cobro (link de Payku sandbox), pagar con tarjeta de prueba, ver la conciliación.
- [ ] Si algo falla al cifrar: el log dice `KUADRAI_KEK_B64 inválida: <motivo>` (`ausente`, `formato`, `largo`, `demo`), nunca el valor.

## 8. Qué queda en mock en la demo

La bandera `KUADRAI_DEMO=1` de `apphosting.yaml` (valor exacto `"1"`) activa el **modo demo en la nube** (T-53, `demoNubePermitida` en `lib/data/cobros/politica.ts`). Solo vale dentro de la plataforma y con Payku lejos de producción: con `PAYKU_ENV=production` o `PAYKU_PERMITIR_PRODUCCION=true` queda apagado. Sin la bandera, todo lo de abajo falla cerrado como antes.

- Registro de perfiles (T-55): **cerrado** en la nube salvo `KUADRAI_REGISTRO_ABIERTO=1`, que no está en `apphosting.yaml`. Antes de abrirlo hace falta el aviso de privacidad. Ver `docs/registro-frontend.md`.
- SII: `MockSiiAdapter` (por defecto).
- Finanzas abiertas: mock con cartola sintética, habilitado por `KUADRAI_DEMO=1`.
- Cobros (PayIn): depende de si cargaste los tokens de Payku (paso 2.2).
  - **Con `PAYKU_PUBLIC_TOKEN`**: se usa **Payku sandbox real** y el botón "Simular pago (demo)" **no aparece**. El cobro se paga con la tarjeta de prueba.
  - **Sin `PAYKU_PUBLIC_TOKEN`**: se usa el mock de pagos y aparece "Simular pago (demo)", que pasa por el mismo camino de conciliación que el webhook (reconsulta y verificación) y queda auditado como `pago_simulado_demo`.
  - Para pasar de uno a otro, crea o quita el secreto y haz un rollout nuevo (con la aprobación del líder).
  - El mock guarda sus cobros **en memoria**, y Cloud Run los pierde al reiniciar o escalar a 0. Los cobros y payouts siguen en Firestore, pero el mock ya no los conoce. En ese caso la reconsulta automática (webhook) falla y el cobro **nunca** queda pagado. "Actualizar estado" y "Simular pago", que pide el dueño con sesión, vuelven a registrar el cobro en el mock, en estado pendiente.
- PayOut de la wallet: en la nube **nunca** usa el mock (payments-risk T-53). Con los tokens sandbox usa Payku sandbox; sin ellos el botón de la wallet responde que el pago no está disponible. Así un PayOut inventado no puede marcar como pagado un cobro real de Payku sandbox.
- WhatsApp: el canal real está apagado (sin `KUADRAI_WHATSAPP_REAL`). Con `KUADRAI_DEMO=1` funcionan la vinculación y el **simulador** de `/whatsapp`, ambos con sesión. El simulador solo escribe desde el número vinculado de la propia persona. El webhook público `POST /api/whatsapp/webhook` **sigue cerrado** en la nube: el secreto y el verify token de demo están en el repo, así que ahí se rechazan y una petición firmada con ellos no se procesa. Si algún día se enciende `KUADRAI_WHATSAPP_REAL=1`, el simulador se apaga para no mezclar el mock con Meta. **Antes de encender el canal real en este proyecto, borra las colecciones `waVinculos` y `waVinculaciones`:** en la demo se vincula sin SMS real, así que cualquier persona pudo vincular un número que no es suyo, y con el canal real los mensajes de ese número se atribuirían a esa cuenta. Pide a quienes prueben la demo usar números ficticios. Detalle en `lib/data/whatsapp/canal.ts`.
- Lo que sigue siendo **solo del emulador**, también con `KUADRAI_DEMO=1`: `KUADRAI_PAGOS_DEMO` y la espera configurable de cuenta nueva de la wallet (`pagosDemoPermitidos`).

## 9. Costos esperados (~0)

Con `minInstances: 0` no hay instancias encendidas en reposo. Para el tráfico de una demo, todo debería caber en las cuotas gratuitas (confírmalas en la consola, cambian):

| Servicio | Uso de la demo | Cuota gratuita aproximada |
|---|---|---|
| Cloud Run (App Hosting) | Pocos miles de requests | 2 M requests, 180 000 vCPU-s y 360 000 GiB-s al mes |
| Cloud Build | Un build por rollout manual | Minutos de build gratis al mes |
| Artifact Registry | Una imagen por rollout | 0,5 GB: política de limpieza que deje las 3 últimas |
| Secret Manager | 5 secretos con 1 versión cada uno | 6 versiones activas y 10 000 accesos al mes |
| Firestore | Datos sintéticos | 50 000 lecturas y 20 000 escrituras al día |
| Cloud KMS | **No se usa** (ADR-0009) | — |

Primera instancia en frío: unos segundos de arranque; se acepta para la demo. Al terminar la hackathon: borrar el backend o bajar `maxInstances`, y desvincular la facturación si no se sigue (ADR-0007).

## 10. Cargar datos de demo (seed remoto, T-51)

Carga en el proyecto real los mismos datos **100 % sintéticos** del seed de emuladores (Camila, Rodrigo, Paula y Diego, con emails `@demo.kuadrai.test`). Lo corre **a mano** una persona con acceso al proyecto, después de los pasos 2 y 4, y con aprobación del líder (escribe en la base de producción). Nunca lo corre CI ni un agente.

Qué hace y qué no:

- Usa la **misma KEK y los mismos peppers que App Hosting**. Si no, la app no abre los campos cifrados (KEK) ni calzan los blind index, los links de confirmación y la firma del mandato (peppers). Por eso se leen de Secret Manager y no se generan.
- Sella con `EnvKeyWrapper` (versión `env:v1`, ADR-0009). Rechaza la KEK, los peppers y la contraseña de los emuladores.
- Solo escribe los ids deterministas del seed y usuarios `seed-*` con email del dominio de demo. Antes de escribir **verifica todo**: si un documento del seed ya existe con otro dueño, si el uid de un usuario del seed existe en Auth sin la marca `demo`, o si su email lo usa otra cuenta, **aborta sin escribir nada**.
- Es idempotente: correrlo de nuevo vuelve los documentos del seed a su estado inicial (fechas relativas a hoy). No toca lo que la app creó durante la demo (otros ids) ni la cadena de auditoría: un cobro del seed ya pagado puede volver a quedar "pagable" (solo sandbox) y el estado quedar desalineado con la auditoría. Para una demo limpia, mejor partir de un proyecto sin uso.
- Los usuarios quedan con la contraseña de `KUADRAI_DEMO_PASSWORD` y el custom claim `{ roles, demo: true }`.
- Imprime solo conteos. Nunca imprime secretos ni la contraseña.

### 10.1 Requisitos

- [ ] `gcloud` con sesión en una cuenta con acceso al proyecto: `gcloud auth login`.
- [ ] Credenciales de aplicación (ADC) para el Admin SDK, con el proyecto de cuota:
  ```powershell
  gcloud auth application-default login
  gcloud auth application-default set-quota-project kuadrai
  ```
- [ ] Tu cuenta necesita leer los tres secretos (`roles/secretmanager.secretAccessor`, o ser owner) y escribir en Firestore y Auth (`roles/firebase.admin` o owner). Si te dieron `secretAccessor` solo para esto, quítalo al terminar (ADR-0009: nadie más que el backend debería tenerlo).
- [ ] Una **PowerShell nueva**, solo para esto, desde la raíz del repo. Sin emuladores en la sesión.

### 10.2 Cargar los secretos en la sesión (sin verlos ni guardarlos)

Cada valor va directo de `gcloud` a una variable de entorno **de esta sesión**: no se imprime, no se escribe en un archivo y el historial guarda el comando, no el valor. La contraseña de demo se escribe oculta con `Read-Host -AsSecureString` (al menos 12 caracteres y distinta de la del emulador). Genérala **aleatoria** con el gestor de contraseñas del equipo; no reutilices una contraseña personal ni de otro servicio, no la publiques junto a la URL y rótala con otra corrida al terminar la demo. Es la que se usa para entrar con los usuarios de demo.

Usa una ventana de PowerShell **dedicada**: las variables las heredan todos los procesos hijos, así que no corras otros comandos (`pnpm install`, scripts, `npx`) en ella mientras tenga los secretos.

```powershell
Remove-Item Env:FIRESTORE_EMULATOR_HOST, Env:FIREBASE_AUTH_EMULATOR_HOST, Env:FIREBASE_STORAGE_EMULATOR_HOST, Env:FIREBASE_EMULATOR_HUB, Env:GCLOUD_PROJECT -ErrorAction SilentlyContinue
$env:KUADRAI_KEK_B64            = (gcloud secrets versions access latest --secret=kuadrai-kek-b64 --project=kuadrai)
$env:KUADRAI_PEPPER_BLIND_INDEX = (gcloud secrets versions access latest --secret=kuadrai-pepper-blind-index --project=kuadrai)
$env:KUADRAI_PEPPER_TOKENS      = (gcloud secrets versions access latest --secret=kuadrai-pepper-tokens --project=kuadrai)
$clave = Read-Host -AsSecureString "Contraseña de los usuarios de demo"
$env:KUADRAI_DEMO_PASSWORD = [System.Net.NetworkCredential]::new("", $clave).Password
Remove-Variable clave
```

No hagas `echo $env:...` ni `Get-ChildItem Env:` en esta ventana. Si un secreto tiene más de una versión, usa la misma versión que tiene el backend (por defecto `latest`).

### 10.3 Simular y cargar

Primero en modo simulación (solo lee y cuenta lo que escribiría):

```powershell
pnpm --filter @kuadrai/seed seed:remoto -- --proyecto kuadrai --confirmo-proyecto-real kuadrai --simular
```

Si no hay conflictos y los conteos se ven bien, carga de verdad:

```powershell
pnpm --filter @kuadrai/seed seed:remoto -- --proyecto kuadrai --confirmo-proyecto-real kuadrai
```

- Si aborta por configuración, el mensaje dice qué variable o argumento falta o está mal, nunca su valor.
- Si aborta por conflicto, lista las rutas del seed afectadas (ids sintéticos) y **no escribió nada**. No borres a mano datos que no reconozcas: avisa al líder.
- Prueba de humo: entra en la app con `camila@demo.kuadrai.test` y la contraseña de demo; en `/dashboard` deben verse sus cobros, sin errores de descifrado en los logs.

### 10.4 Al terminar: borrar los secretos de la sesión

```powershell
Remove-Item Env:KUADRAI_KEK_B64, Env:KUADRAI_PEPPER_BLIND_INDEX, Env:KUADRAI_PEPPER_TOKENS, Env:KUADRAI_DEMO_PASSWORD -ErrorAction SilentlyContinue
```

Y cierra la ventana de PowerShell. Después:

- [ ] `gcloud auth application-default revoke` (la credencial de ADC queda en `%APPDATA%gcloud` con alcance amplio).
- [ ] Quita el rol `secretAccessor` si se dio solo para esto.
- [ ] Revisa en los registros de auditoría de Secret Manager (§6.1) que solo hubo los accesos esperados.

Si alguien con la contraseña de demo cambió el email de un usuario `seed-*`, la siguiente corrida aborta ("ya existe en Auth con otro email"): borra ese usuario `seed-*` (con claim `demo`) desde la consola de Authentication y vuelve a correr el seed.
