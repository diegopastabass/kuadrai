# Deploy de la demo en Firebase App Hosting (T-49)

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

`apps/web/apphosting.yaml` ya trae `runConfig` (0 a 2 instancias, 1 vCPU, 512 MiB) y las variables. **No lleva `NEXT_PUBLIC_*`**: en el build, App Hosting inyecta `FIREBASE_WEBAPP_CONFIG` (config web pública de la app asociada) y `FIREBASE_CONFIG`. `next.config.ts` expone `FIREBASE_WEBAPP_CONFIG` al navegador y `lib/firebase/client.ts` la lee si no hay `NEXT_PUBLIC_FIREBASE_*`. El Admin SDK usa `FIREBASE_CONFIG` y las credenciales de la cuenta de servicio del backend (ADC).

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

- SII: `MockSiiAdapter` (por defecto).
- Finanzas abiertas: mock con cartola sintética, habilitado por `KUADRAI_DEMO=1`.
- WhatsApp: el canal real está apagado (sin `KUADRAI_WHATSAPP_REAL`); en la plataforma el mock no corre porque `NODE_ENV=production` (ver `lib/data/whatsapp/canal.ts`).
- Cobros sin token: el mock de pagos solo corre fuera de producción; en la plataforma se necesitan los tokens sandbox del paso 2.2.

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
