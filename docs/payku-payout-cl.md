# Payku PayOut y Wallet, Chile (CLP): extracto (consultado el 2026-12-05)

Fuentes:
- Documento completo: https://docs.payku.com/ai/payku-docs-es.md. La sección «## Wallet» de Chile empieza cerca del carácter 185.000.
- Página de wallet: https://docs.payku.com/cl/api/wallet/
- OpenAPI: https://docs.payku.com/specs/openapi-cl-es-v1.yaml

Sandbox: `https://des.payku.cl/api`. Producción: `https://app.payku.cl/api`. **kuadrAI usa solo el sandbox para PayOut ([ADR-0008](adr/0008-payout-sandbox.md)).**

Leyenda: **[L]** = fragmento literal (vía WebFetch, citas cortas: contrastar con la fuente) · **[I]** = inferencia · **[ND]** = no documentado.

## 1. `POST /api/wallet/payout`

Headers [L]: `Authorization: Bearer TOKEN_PUBLICO`, `Sign: SHA256-REQUEST-PATH-VALUE-TOKEN-PRIVADO`, `Content-Type: application/json`.

| Campo | Tipo | Oblig. | Máx. | Nota |
|---|---|---|---|---|
| email | string | sí | 50 | Email del usuario |
| phone | string | no | 20 | |
| subject | string | sí | 200 | Descripción de la orden |
| currency | string | sí | 6 | `CLP` |
| order | string | sí | 50 | Orden del comercio |
| amount | integer | sí | 14 dígitos | CLP enteros. Mínimo: [ND] |
| accountbank_name | string | sí | 180 | Nombre del titular |
| accountbank_rut | string | sí | 15 | RUT del titular, formato `111111111` (sin puntos ni guion, con DV) |
| accountbank_sbif | string | sí | 4 | Código del banco, por ejemplo `0001` (de `GET /api/banks?currency=clp`) |
| accountbank_type | string | sí | 1 | 1 Corriente · 2 Vista/Cuenta RUT · 3 Ahorro |
| accountbank_num | string | sí | 200 | BancoEstado (sbif 0012): máximo 12 caracteres |
| url_notify | string | no | 600 | Recibe el resultado |
| additional_parameters | object | no | 4000 | `parameter_1`, `parameter_2`, `order_ext` |

## 2. Firma `Sign`

- En el payout solo aparece el marcador; la página de wallet no explica cómo se calcula.
- La sección general de firma de Chile [L]: `urlencode(path)`, `ksort(data)`, `key=urlencode(val)` unidos con `&` (se excluyen los objetos y arreglos), `concat = path & params` y HMAC-SHA256 con el token privado.
- [I] Para el payout: path `/api/wallet/payout`, todos los campos escalares en orden alfabético, sin `additional_parameters`. **Hay que probarlo en el sandbox.**
- Firma de los GET sin body: [ND].

## 3. Respuestas

- 200 [L]: `{ status: "success" | "failed", identifier_wallet, identifier_payout }`. No basta con el código HTTP: hay que revisar `status`.
- 400 [L]: `status: "failed"`, `type: "Unprocessable Entity"`, `message_error` con la lista de campos.
- 401 [L]: `waiting token public`.
- Error por saldo insuficiente: [ND].

## 4. Consulta

- `GET /api/payoutv3/{identificadorPayout}` [L] devuelve el payout con `status`, `update_at`, `origin_wallet` y `reason_rejection`.
- Estados: `pending`, `processing`, `success`, `banking_error` y `fraud_prevention`.

## 5. Webhook `url_notify`

- Payload [L]: `{ id, identifier_payout, order, status, update_at, customer{ name, phone, document, number } }`.
- **Sin firma documentada**: siempre hay que reconsultar `GET /api/payoutv3/{id}`.
- El payload trae datos del titular: no guardarlos y no loguearlos.

## 6. Wallet

- `GET /api/wallet` [L]: `amount_available`, `currency` y `wallet_movements[]`.
- `GET /api/wallet/list?page&per_page` [L].
- `POST /api/wallet/withdraw` existe, pero **está prohibido** en kuadrAI.

## 7. Bancos

`GET /api/banks?currency=clp` [L] devuelve `banks[]{ code, name, currency }`. Autenticación: [ND].

## 8. Sandbox

- [L], solo en ambiente de desarrollo: los montos **1000, 2000 y 3000** se aprueban automáticamente; **1500, 2500 y 3500** se rechazan automáticamente.
- Saldo inicial y cómo se carga el sandbox: [ND].

## 9. Idempotencia

- [ND]: no hay header de idempotencia ni se dice si `order` es único.
- kuadrAI usa como `order` el id del pago preparado, más un lock propio. Si hay timeout, el pago queda en estado "incierto" y no se reintenta solo, porque el GET es por `identifier_payout` y no por `order`.
