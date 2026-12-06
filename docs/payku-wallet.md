# Wallet de Payku: investigación (2026-12-05)

Feedback de la organización del evento: "aplicar el servicio de llamada a wallet". Hoy la **regla de dinero 1** de `AGENTS.md` y el §7 de `docs/payku.md` prohíben `/api/wallet/*`, `/api/payout*` y `/api/escrow`, sin distinguir lectura de escritura. Permitir solo lectura es un **cambio de regla**: requiere decisión del equipo y un ADR.

## Qué es

Billetera de la cuenta Payku del comercio: saldo disponible y movimientos (ingresos, liquidaciones, payouts). Permite retirar a la cuenta bancaria del comercio y pagar a terceros ([docs wallet CL](https://docs.payku.com/cl/api/wallet/), [OpenAPI](https://docs.payku.com/specs/openapi-cl-es-v1.yaml)). Cómo se recarga y qué requisitos tiene: [NO VERIFICADO].

## Endpoints (prod `https://app.payku.cl/api`, sandbox `https://des.payku.cl/api`)

| Tipo | Método y ruta | Qué hace | Auth |
|---|---|---|---|
| Lectura | `GET /api/wallet` | Saldo (`amount_available`) | Bearer + Sign |
| Lectura | `GET /api/wallet/list?page&per_page` | Movimientos paginados | Bearer + Sign |
| Lectura | `GET /api/wallet/{id}` | Un movimiento | Bearer + Sign |
| Lectura | `GET /api/payout/{id}`, `GET /api/payoutv3/{id}` | Detalle de un payout | Bearer + Sign |
| Lectura | `POST /api/conciliation` (rango ≤ 30 días) | Liquidaciones: depósito, comisión, fecha | Bearer |
| **Mueve plata** | `POST /api/wallet/withdraw` | Retiro a la cuenta del comercio | Bearer + Sign |
| **Mueve plata** | `POST /api/wallet/payout` | Pago a un tercero | Bearer + Sign |
| **Libera fondos** | `POST /api/escrow` | Libera transacciones en escrow | Bearer |

Cómo se firma un GET sin body con `Sign`: [NO VERIFICADO]. No hay deep links documentados al panel de retiros: solo `https://app.payku.cl/`.

## Riesgos legales (según las fuentes)

- **Custodia** es un servicio regulado por la Ley Fintec ([CMF Educa](https://www.cmfchile.cl/educa/621/w3-article-85169.html)).
- Los **PSIP** hacen "transferencias directas desde las cuentas de los clientes a terceros" ([CMF, norma SFA](https://cmfchile.cl/portal/prensa/625/w4-article-82737.html)). Ejecutar `withdraw` o `payout` por cuenta del usuario se parece mucho a eso.
- Si leer la wallet propia con tokens del usuario cae en el perímetro de PSBI: [NO VERIFICADO], requiere opinión legal.
- Los movimientos de payout traen RUT, banco y cuenta de terceros: hay que minimizarlos y no guardarlos (Ley 19.628 / 21.719).
- **Riesgo técnico**: los mismos tokens sirven para leer y para mover plata. Tener el token privado ya da esa capacidad, aunque el código no la use.

## Recomendación (pendiente de decisión del líder)

1. **Wallet de solo lectura**, si el equipo actualiza la regla 1 con un allowlist explícito: `GET /api/wallet`, `GET /api/wallet/list`, `GET /api/wallet/{id}` y `POST /api/conciliation`. Muestra lo cobrado, la comisión, lo depositado y la fecha, conciliado contra las prefacturas.
2. Allowlist en `PaykuAdapter`, con un test que verifique que `withdraw`, `payout` y `escrow` no existen en el bundle ni en las tools de los agentes.
3. Un botón **"Retirar en Payku"** que abre `https://app.payku.cl/`. kuadrAI no ejecuta retiros ni pagos.
4. No guardar los datos bancarios de terceros; si se muestran, enmascarados. Auditar cada lectura.
5. Para la demo, un mock con saldo y movimientos ficticios: no está confirmado que el sandbox tenga fondos.
6. **Preguntar a la organización** si "llamada a wallet" significa solo consulta. Si piden `withdraw` o `payout`, eso choca con la regla 1 y con el perímetro PSIP o de custodia.
