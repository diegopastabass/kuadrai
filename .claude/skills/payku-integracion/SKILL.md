---
name: payku-integracion
description: Cómo integrar Payku en kuadrAI — autenticación Bearer con el token público, firma Sign HMAC-SHA256 con el token privado, creación de transacciones PayIn, webhook urlnotify idempotente con reconsulta de estado, mapeo de estados y endpoints prohibidos. Úsala siempre que escribas o revises código del PaymentProvider, PaykuAdapter, MockPaymentAdapter, el route handler de webhooks, links de cobro, QR o conciliación de pagos de Payku.
---

# Integración con Payku

Referencia completa: `docs/payku.md` (spec OpenAPI v2.1.01).

## Regla número uno
kuadrAI **solo crea cobros** (`POST /api/transaction`) y **consulta su estado**. No ejecuta pagos: prohibidos `/api/wallet/*`, `/api/payout*`, `/api/escrow`, Marketplace (incluido `POST /api/transaction/` con slash final), suscripciones y `POST /api/nullification` (las anulaciones solo se proponen al usuario).

## Arquitectura
- Interfaz `PaymentProvider` (en `packages/shared` o el adaptador): `crearCobro`, `consultarCobro`, `normalizarEstado`.
- `PaykuAdapter` (HTTP propio, tipado contra la spec) y `MockPaymentAdapter` (mismos estados, sin red) para tests y demo offline.
- Tokens solo en servidor (`import "server-only"`), desde Secret Manager / `.env`. Base URL según `PAYKU_ENV` (`development` → `https://des.payku.cl/api`).

## Crear cobro
- Body: `email, order, subject, amount (int CLP), currency: "CLP", payment: 99, urlreturn, urlnotify`.
- `order` = referencia única de kuadrAI (máx 40). Guarda `{ paykuId, order, amount }` antes de mostrar el link.
- Respuesta `{ status, id, url }`; `url` es el link de cobro. Revisa `status` aunque el HTTP sea 200.

## Webhook (`apps/web/src/app/api/webhooks/payku/route.ts`)
1. Valida el body con Zod (no confíes en él).
2. Idempotencia por `payment_key`/`transaction_id`: si ya se procesó, responde 200 y sale.
3. **Reconsulta** `GET /api/transaction/{payment_key}` con el Bearer.
4. Verifica `status === "success"`, `Number(amount) === esperado`, `currency === "CLP"`, `order === referencia` (y `verification_key` igual al del webhook).
5. Recién entonces, en una transacción de Firestore: estado → pagada, conciliación, evento de auditoría.
6. Responde 200. Cualquier discrepancia → alerta de riesgo, sin marcar pagado.

## Firma `Sign` (solo si un endpoint permitido la exigiera)
```ts
createHmac("sha256", PRIVATE).update(`${encodeURIComponent(path)}&${sortedUrlEncodedBody}`).digest("hex")
```
Solo en el servidor. El token privado nunca va al navegador, logs ni LLM.

## Estados
`register`/`pending` → enviada · `success` → pagada (tras verificar) · `rejected` → enviada + alerta · `refunded*` → alerta.

## Tests mínimos
Webhook repetido no duplica · webhook con monto distinto no concilia · webhook sin reconsulta exitosa no concilia · token privado ausente del bundle del cliente.
