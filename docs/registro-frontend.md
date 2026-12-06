# Registro de perfil: contrato para el frontend (T-55)

Lógica en `apps/web/src/lib/data/perfil/` (carril B). El formulario y la pantalla son del carril D.

## Por qué existe

Con la apiKey pública de Firebase cualquiera puede crear un usuario de Auth por REST. Crear la cuenta de Auth **no** da acceso a nada: lo que da acceso es el perfil `users/{uid}` y los custom claims `roles`. Ambos los crea solo la Server Action `crearPerfil`, que es la puerta real.

## Antes de abrir el registro (requisito)

- **Texto de privacidad y consentimiento.** La pantalla debe mostrar el aviso de privacidad (qué datos pedimos, para qué, cuánto tiempo los guardamos, derechos de acceso, rectificación, cancelación y oposición, y cómo ejercerlos), redactado según la Ley 19.628 y diseñado como si rigiera la Ley 21.719. Sin ese texto revisado (skill `cumplimiento-cl`), el registro **no se abre** en la nube.
- El checkbox de aceptación **no** viene marcado. El servidor solo acepta `VERSION_PRIVACIDAD_VIGENTE` (`lib/data/perfil/esquemas.ts`): si el texto cambia, se sube esa constante junto con el texto, y la pantalla manda ese mismo valor. El perfil guarda `privacidad: { version, aceptadaEn }`.
- **Bloqueantes de seguridad (auditoría T-55).** Con el código actual el registro sirve para el emulador y la demo; **no** se abre a desconocidos hasta resolver:
  1. **El RUT es autodeclarado.** Cualquiera puede registrar un RUT ajeno válido: le niega el registro a la persona real, y cuenta de cobro y documentos confían en `users/{uid}.rutIndex`. Falta marcar `rutVerificado` y exigir verificación (proceso manual del equipo, nunca con la clave del SII) antes de registrar cuentas o leer documentos, más un canal de disputa que libere `rutRegistrados` y revoque el perfil con auditoría.
  2. **El límite de intentos es por uid** y los uid son gratis (registro de Auth por REST con la apiKey pública). Falta un límite global o por IP, App Check y exigir correo verificado o proveedor federado antes de crear el perfil.
  3. Cuando exista la cancelación de cuenta (derechos ARCO), debe borrar `rutRegistrados/{rutIndex}` en la misma transacción; si no, el RUT queda bloqueado para siempre.
- **Variable `KUADRAI_REGISTRO_ABIERTO`.** En la nube el registro está **cerrado** por defecto. Solo se abre con `KUADRAI_REGISTRO_ABIERTO=1` (valor exacto `"1"`). **No** está en `apphosting.yaml`: agregarla es una decisión del líder y requiere un rollout con su aprobación. En el emulador (`pnpm dev` con proyecto `demo-*`) siempre está abierto.

## Saber si mostrar el formulario

```ts
import { obtenerEstadoPerfil } from "@/lib/data/perfil/consultas"; // solo en Server Components
const { tienePerfil, tieneRoles, registroAbierto } = await obtenerEstadoPerfil();
```

| Estado | Qué mostrar |
|---|---|
| `tienePerfil && tieneRoles` | Nada: la app normal. |
| `tienePerfil && !tieneRoles` | Botón "Terminar registro": llama a `crearPerfil` con los mismos datos (recupera los roles; ver abajo). |
| `!tienePerfil && registroAbierto` | El formulario. |
| `!tienePerfil && !registroAbierto` | "El registro todavía no está abierto." Sin formulario. |

Llama a `requerirSesion()`: sin sesión redirige a `/login`.

## La acción

```ts
import { crearPerfil } from "@/lib/data/perfil/acciones";
import { MENSAJES_PERFIL, ROLES_REGISTRO, type EntradaCrearPerfil, type ResultadoCrearPerfil } from "@/lib/data/perfil/esquemas";
```

Entrada (objeto estricto: un campo de más se rechaza):

| Campo | Tipo | Notas |
|---|---|---|
| `nombreVisible` | string | 1 a 80 caracteres. El servidor quita los caracteres invisibles y los espacios repetidos. |
| `rol` | `"freelancer"` \| `"pyme"` | `ROLES_REGISTRO`. **"contador" no se puede elegir.** |
| `tipoContribuyente` | `"persona_natural"` \| `"empresa"` | |
| `llevaContabilidad` | boolean | |
| `inicioActividades` | boolean | |
| `rut` | string | Con o sin puntos y guion. Se valida con módulo 11. |
| `aceptaPrivacidad` | `true` | Literal: `false` se rechaza. |
| `versionPrivacidad` | string | Debe ser igual a `VERSION_PRIVACIDAD_VIGENTE` (hoy `"2026-12-v1"`); otra versión se rechaza. |

Respuesta (`ResultadoCrearPerfil`):

- `{ ok: true, renovarSesion: boolean, mensaje }`
- `{ ok: false, mensaje, campo? }`: si viene `campo`, muestra el mensaje junto a ese campo; si no, arriba del formulario.

Mensajes (`MENSAJES_PERFIL`, ya en español de Chile):

| Clave | Cuándo |
|---|---|
| `registroCerrado` | Registro cerrado en este entorno. |
| `entradaInvalida` | Forma inválida o campos extra. |
| `nombreVacio`, `nombreLargo`, `rolInvalido`, `tipoContribuyente`, `siNo`, `privacidad` | Error de un campo (`campo` indica cuál). |
| `rutInvalido` | El RUT no pasa el módulo 11 (`campo: "rut"`). |
| `rutNoDisponible` | El RUT ya está registrado. Es **genérico a propósito**: no confirma si existe ni a quién pertenece. No lo cambies por "ese RUT ya existe". |
| `limite` | Más de 5 intentos en 24 horas. |
| `error` | Falla interna. |
| `errorClaims` | El perfil quedó guardado, pero no se pudo terminar. Reintentar con los mismos datos lo arregla. |
| `creado` / `yaExiste` | Éxito: perfil nuevo o perfil que ya existía. |

Un perfil existente **nunca** se modifica por esta vía: ni el RUT, ni el nombre, ni el rol. Si al perfil le faltan los roles en Auth (por un fallo a medias), la acción los vuelve a poner desde el perfil.

## Renovar la sesión (obligatorio si `renovarSesion: true`)

La session cookie guarda los roles que tenía el token cuando se creó, así que tras `crearPerfil` la cookie actual sigue **sin** roles. Pasos exactos en el cliente:

```ts
import { getAuth } from "firebase/auth";

const r = await crearPerfil(datos);
if (r.ok && r.renovarSesion) {
  const user = getAuth().currentUser; // el mismo usuario que inició sesión
  if (!user) { router.replace("/login"); return; }
  const idToken = await user.getIdToken(true); // true = token nuevo, con los claims `roles`
  const res = await fetch("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" }, // obligatorio (si no, 415)
    body: JSON.stringify({ idToken }), // solo este campo
    credentials: "same-origin",
  });
  if (res.status !== 204) { router.replace("/login"); return; } // 401: login muy antiguo
  router.replace("/dashboard");
  router.refresh();
}
```

**Ojo:** POST /api/session solo canjea tokens cuyo **login** (`auth_time`) sea de hace menos de 5 minutos. `getIdToken(true)` renueva el token pero no cambia `auth_time`. Si la persona tardó más de 5 minutos en llenar el formulario desde que inició sesión, la respuesta será 401: mándala a `/login` con un aviso ("Vuelve a entrar para terminar") y, al volver a entrar, ya tendrá sus roles. Lo más simple es mostrar el formulario justo después del login o del alta de la cuenta de Auth.

## Seguridad (lo que hace el servidor)

- Registro cerrado en la nube salvo `KUADRAI_REGISTRO_ABIERTO=1`.
- 5 intentos por usuario cada 24 h (los RUT inválidos no cuentan): así no sirve para adivinar qué RUT están registrados.
- RUT único: registro `rutRegistrados/{rutIndex}` más una búsqueda en los perfiles, en la misma transacción. `rutRegistrados` está cerrado a los clientes en `firestore.rules`.
- RUT sellado (AAD = uid + `users/{uid}`) con blind index. Nunca se guarda ni se loguea en claro, y tampoco el nombre. La auditoría (`perfil.crear`, `perfil.roles.reaplicar`) no lleva datos personales.
