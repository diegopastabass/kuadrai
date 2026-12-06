# Payku — integración PayIn de kuadrAI

> Fuente: especificación OpenAPI de Payku Chile v2.1.01 (`S` = https://docs.payku.com/specs/openapi-cl-es-v1.yaml), revisada el 2026-12-05. No hay instrucciones de la organización de la hackathon en el repo; si llegan, **mandan sobre esto**.
> Regla de producto (AGENTS.md): kuadrAI crea cobros (PayIn). PayOut de la wallet de la propia pyme solo en **sandbox** y con firma humana ([ADR-0008](adr/0008-payout-sandbox.md)). Nunca withdraw, escrow ni marketplace.

## 1. Ambientes y tokens
- Producción: `https://app.payku.cl/api` · Desarrollo/sandbox: `https://des.payku.cl/api` (S, `servers`).
- Tokens: cuenta Payku → Integración → "Tokens integración y API" (público y privado).
- Consola de pruebas: https://testing-apirest.payku.cl/ · Postman: https://docs.payku.com/postman/payku-cl-es.postman_collection.json
- TLS 1.3 obligatorio.
- Variables: `PAYKU_PUBLIC_TOKEN`, `PAYKU_PRIVATE_TOKEN`, `PAYKU_ENV=development` (Secret Manager / `.env` local; nunca `NEXT_PUBLIC_`).

## 2. Autenticación
- Todas las solicitudes: `Authorization: Bearer <TOKEN_PUBLICO>`.
- `Sign` solo es obligatorio en suscripciones, anulación, mall y wallet/payout. **`POST /api/transaction` y `GET /api/transaction/{id}` no lo llevan.**
- String a firmar: `encodeURIComponent(path)` + `&` + parámetros del body ordenados por key, `key=value` url-encoded (espacio `+`), unidos con `&`, excluyendo objetos/arreglos. HMAC-SHA256 con el token privado, en hex. Verificado contra el ejemplo `/api/suclient` de la doc.

```ts
import { createHmac } from "node:crypto";
export function paykuSign(path: string, body: Record<string, unknown>, privateToken: string) {
  const qs = new URLSearchParams(
    Object.keys(body).sort()
      .filter((k) => body[k] !== null && typeof body[k] !== "object")
      .map((k) => [k, String(body[k])]),
  ).toString();
  return createHmac("sha256", privateToken).update(`${encodeURIComponent(path)}&${qs}`).digest("hex");
}
```
No verificado: firma de GET sin body (no se necesita hoy).

## 3. Crear cobro: `POST /api/transaction`
| campo | tipo | notas |
|---|---|---|
| email | string(email) | máx 100 |
| order | string | máx 40 — **referencia de kuadrAI** (conciliación casi segura) |
| subject | string | máx 2000 |
| amount | integer | CLP entero, máx 14 dígitos |
| currency | string | `"CLP"` |
| payment | integer | 1 Webpay, 4 Etpay, 6 Pago46, 9 Mach, 19 Fintoc, 23 Tenpo, 26 Floid, 31 Google/Apple Pay, **99 todos**, 100–102 Webpay cuotas |
| expired | `YYYY-MM-DD HH:mm:ss` | opcional, ≥ 5 min futuro (hora de Santiago), exige urlreturn |
| urlreturn | url | máx 200 |
| urlnotify | url | máx 600 — webhook |
| additional_parameters | object | máx 4000; `order_ext` reservado; obligatorio con payment 4/19/26 (`payer_rut`) |

- Obligatorios en la práctica (por el error de ejemplo): email, order, subject, amount.
- Respuesta: `{ status, id: "trx…", url }` → **`url` es el link de cobro** (se muestra con QR).
- ⚠ `/api/transaction/` **con slash final** es Marketplace: no usarlo.

## 4. Estado: `GET /api/transaction/{id}`
- Respuesta: `status, id, created_at, order, email, subject, amount` (**amount viene como string** → parsear a entero), `payment{ media, transaction_id, payment_key, transaction_key, verification_key, authorization_code, last_4_digits, installments, deposit_date, currency }`, `nullify`, `gateway_response`.
- Estados: `register` (creada) · `pending` · `success` (pagada) · `rejected`; también `refunded partial` / `refunded`.

| Payku | Prefactura kuadrAI |
|---|---|
| register | enviada |
| pending | enviada (pago en curso) |
| success | pagada → conciliada tras verificación |
| rejected | enviada + alerta |
| refunded / refunded partial | alerta (propuesta al usuario) |

## 5. Webhook `urlnotify`
- POST con `{ transaction_id, payment_key, transaction_key, verification_key, order, status }`.
- **Sin firma documentada** → tratarlo como no confiable: responder 200 idempotente, **reconsultar `GET /api/transaction/{payment_key}`** y comparar status, amount, currency, order (y `verification_key`) antes de conciliar. Todo a auditoría.
- No documentado: reintentos, timeouts, IPs de origen.
- En local: túnel (`cloudflared`/`ngrok`) hacia el emulador.

## 6. Errores
- Muchos errores llegan con HTTP 200 y `status: "failed"` → revisar siempre `status`.
- Forma: `{ status: "failed", type, message_error }`. Códigos: 400, 401, 403, 404, 405, 406, 410, 422, 429, 500, 503.
- No documentado: montos mín/máx ni límites de rate.

## 7. Endpoints
**Permitidos**: `POST /api/transaction`, `GET /api/transaction/{id}`, `GET /api/transaction`, `GET /api/paymentmethods`, `GET /api/banks`.

**Solo en sandbox (ADR-0008)**: `POST /api/wallet/payout`, `GET /api/payoutv3/{id}`, `GET /api/wallet`, `GET /api/wallet/list`, `GET /api/banks`.

**Prohibidos en kuadrAI**: `/api/wallet/withdraw`, cualquier payout fuera del sandbox, `/api/escrow`, Marketplace (`/api/maclient`, `/api/maaffiliation`, `POST /api/transaction/`), `POST /api/nullification` (solo se propone), suscripciones `/api/su*`, `/api/mall`.

## 8. Tarjetas de prueba (sandbox)
| Tarjeta | Número | CVV | Resultado |
|---|---|---|---|
| VISA | 4051 8856 0044 6623 | 123 | aprobada |
| AMEX | 3700 0000 0002 032 | 1234 | aprobada |
| Mastercard | 5186 0595 5959 0568 | 123 | rechazada |
| Redcompra | 4051 8842 3993 7763 | — | aprobada |
| Redcompra | 5186 0085 4123 3829 | — | rechazada |

Cualquier fecha de expiración. Autenticación de prueba con RUT 11.111.111-1 / clave 123.
