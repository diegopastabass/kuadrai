# Payku: URLs que registrar para el deploy (T-50)

> **Solo sandbox** (`PAYKU_ENV=development`, `https://des.payku.cl/api`). Payku en producción o con dinero real requiere aprobación del líder (AGENTS.md).
> Los tokens (`PAYKU_PUBLIC_TOKEN`, `PAYKU_PRIVATE_TOKEN`) y el `Sign` HMAC viven solo en el servidor (Secret Manager). Nunca van al navegador, a una URL, a un log ni al LLM.

`<app>` = origen público de App Hosting, por ejemplo `https://<backend>--<proyecto>.<región>.hosted.app`. Es el mismo valor que `KUADRAI_ORIGEN_APP` (su primer origen), del que el servidor arma las URLs por transacción. Nunca se arman desde el header `Host`.

## 1. URLs del panel de Payku

| Campo del panel | URL | Qué hace |
|---|---|---|
| Pago exitoso | `<app>/pago/exitoso` | Página pública, sin sesión y `noindex`. Muestra un mensaje neutro ("la pyme verá el pago confirmado cuando Payku lo notifique"). No lee parámetros ni datos del cobro, y no muestra montos. |
| Pago rechazado | `<app>/pago/rechazado` | Página pública, sin sesión y `noindex`. Dice que el pago no se completó y que puede volver al link que le enviaron. No muestra datos. |
| Notificación (PayIn) | `<app>/api/webhooks/payku` | URL genérica, **sin** `c` ni `t`. El handler no lee el cuerpo, no procesa nada y responde el mismo 200 genérico. Solo deja un log constante, sin datos personales, a lo más una vez por minuto por instancia. |
| Notificación PayOut (si el panel la pide) | `<app>/api/payku/payout` | Sin `t` válido no se procesa: lee y valida el cuerpo (≤ 8 KB) y responde 200 genérico, o 429 si se excede el límite por instancia. El PayOut real registra su propia `url_notify` firmada por payout (ADR-0008). |

## 2. Qué manda cada transacción (lo que de verdad se usa)

`POST /api/transaction` acepta `urlreturn` (máximo 200) y `urlnotify` (máximo 600) **por transacción** (docs/payku.md §3). kuadrAI manda los dos (`urlsDeCobro` en `apps/web/src/lib/data/cobros/esquemas.ts`):

- `urlreturn = <app>/pago/exitoso`. Antes era `<app>/cobros`, que mandaba al pagador (cliente de la pyme, sin cuenta) al login.
- `urlnotify = <app>/api/webhooks/payku?c=<cobroId>&t=<HMAC>`, firmada por cobro. Solo se manda si `<app>` es https. Este es el **único** camino que concilia, y siempre con reconsulta `GET /api/transaction/{id}` y verificación de monto, moneda y orden (webhook ≠ pagado).

## 3. Decisiones

- **El regreso del navegador no prueba nada.** Payku puede agregar parámetros a `urlreturn`, y cualquiera puede escribirlos. Las páginas no los leen, así que "pagado" lo decide solo el webhook firmado más la reconsulta. Mostrar el estado conciliado en la página exigiría un identificador no adivinable en la URL de retorno. Se dejó fuera por simple y seguro.
- **Notificación de panel → 200, no 4xx.** La doc no dice nada de reintentos ni timeouts (docs/payku.md §5). Un 4xx o 5xx podría provocar reintentos sin fin y no sirve de nada, porque el cobro llega por su URL firmada. El 200 es idéntico al de una firma inválida, así que no revela nada. No se audita en Firestore: sería una escritura gratis para cualquiera sin credenciales.
- `/pago/*` no está en `RUTAS_PROTEGIDAS` (el proxy no la redirige). No se tocó `proxy.ts`. Lo cubre el test `apps/web/src/lib/data/cobros/retorno.test.ts`.

## 4. Por confirmar en sandbox

- **Nombres y campos exactos del panel** (exitoso, rechazado, notificación): no están en la doc local. Hay que verlos en `https://des.payku.cl` → Integración.
- **URL de rechazo por transacción:** la spec v2.1.01 no la documenta (solo `urlreturn`). No se manda ningún campo inventado. Falta confirmar si Payku usa `urlreturn` también al rechazar o la URL de rechazo del panel.
- **Prioridad:** falta confirmar si `urlreturn` y `urlnotify` por transacción mandan sobre las del panel.
- **Parámetros que Payku agrega al volver** (por ejemplo `?order=` o el id): se ignoran igual, pero conviene anotarlos.
- **Reintentos de la notificación:** falta saber si Payku reintenta ante un no-200, con qué frecuencia y con qué timeout.
- **Verificación al registrar:** falta saber si el panel prueba la URL de notificación con un GET o un POST. Hoy el handler solo expone `POST`, así que un GET daría 405.
- **Panel de PayOut:** falta saber si pide su propia URL de notificación.
- **Headers de las páginas:** `next.config.ts` ya aplica `Cache-Control: no-store` y `Referrer-Policy: no-referrer` a `/pago/:path*`, igual que en `/confirmar` (revisar en el deploy que Next no reemplace el `Cache-Control` de páginas prerenderizadas).
