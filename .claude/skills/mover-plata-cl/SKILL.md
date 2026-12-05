---
name: mover-plata-cl
description: Reglas operativas para todo código de kuadrAI que prepare, verifique o concilie dinero — RUT módulo 11, titular de cuenta vs RUT del emisor, límites por operación y por día, cuándo exigir aprobación humana o de dos personas, mandatos de agentes y señales de cuenta mula. Úsala al escribir pagos preparados, alias, fiado, dividir gastos, cobros grupales, el agente de Pagos o de Riesgo, aunque no se mencione "riesgo". Complementa cumplimiento-cl (no la repite: lo legal está allá).
---

# Mover plata en Chile (operativo)

Lo legal (no tocar la plata, no pedir credenciales) está en `cumplimiento-cl`. Esto es **cómo** se implementa sin errores.

## 1. Identidad del destino
- Valida todo RUT con módulo 11 (`esRutValido` de `@kuadrai/shared`) antes de guardarlo. Normaliza a `12345678-5`.
- Un destino de pago (alias, cuenta del freelancer) es **verificado** solo si el titular coincide con el RUT del emisor de la boleta o del dueño del alias. Si no coincide → señal de riesgo alta y pago bloqueado.
- Quien paga ve nombre + alias, **nunca** la cuenta completa (máximo los últimos 4 dígitos).

## 2. Cambio de destino (suplantación)
- Cualquier cambio de cuenta o del destino de un alias **bloquea** los pagos preparados hacia ese destino hasta reconfirmar por un canal distinto al que pidió el cambio (p. ej. pidió por WhatsApp → confirma en la app con reautenticación).
- Registra el cambio y la reconfirmación en auditoría.

## 3. Límites (tabla de configuración, no hardcodeados)
| Parámetro | Valor demo | Efecto |
|---|---|---|
| Máximo por operación | $1.000.000 | sobre esto → rechazo |
| Máximo diario por destinatario | $2.000.000 | sobre esto → rechazo |
| Umbral de segunda aprobación | $300.000 | dueño + socio/contador, o reautenticación reciente (< 5 min) |
| Tope de fiado por cliente | configurable por usuario | bloquea nuevas ventas al fiado |

## 4. Mandatos
- Esquema mínimo: `{ id, ownerUid, operaciones: ("emitir_cobro"|"aceptar_cobro"|"negociar")[], contrapartes: id[], maxPorOperacion: Clp, maxTotal: Clp, vigenteHasta, proposito, firma (JWS), creadoEn }`.
- El **backend** valida cada operación contra el mandato (tipo, contraparte, monto, acumulado, vigencia). El LLM nunca decide si algo está dentro del mandato.
- Fuera del mandato → rechazo + evento de auditoría + alerta en "Hoy". Nunca "pedir permiso al LLM".
- Texto legible para la UI: "kuadrAI puede preparar pagos hasta $450.000 a Camila Rojas por el diseño del catálogo, hasta el 31/12; tú confirmas cada pago".

## 5. Señales de cuenta mula (puntaje explicable)
Cada señal suma puntos y se muestra por nombre (nunca caja negra):
| Señal | Puntos |
|---|---|
| Titular ≠ RUT del emisor | 40 |
| Misma cuenta asociada a varios RUT | 30 |
| Cuenta recién creada/registrada que recibe un monto alto | 20 |
| Muchos pagadores distintos en poco tiempo | 20 |
| Cambio reciente de destino sin reconfirmar | 30 |
| Mensaje con urgencia o "paga a esta cuenta nueva" | 20 |
| Monto fuera del patrón histórico (> 3× la mediana) | 15 |
| Posible duplicado (mismo monto, destinatario y referencia en 72 h) | 25 |

≥ 60 → **bloquear** · 30–59 → pedir confirmación reforzada · < 30 → OK. Umbrales en configuración.

## 6. Dinero en código
- `Clp` (enteros). Nunca `float`, nunca `toFixed` para dinero.
- Abonos, saldos y estados de cobro: **transacción de Firestore**, escrita por el servidor.
- Idempotencia: cada operación lleva `idempotencyKey`; repetirla no duplica efectos.
