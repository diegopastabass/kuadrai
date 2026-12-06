# ADR-0008: PayOut de Payku solo en sandbox, con firma humana y datos bancarios cifrados

- Estado: aceptado · 2026-12-06 · decisión del líder de integración
- Reemplaza en parte la regla de dinero 1 de `AGENTS.md` y el §7 de `docs/payku.md`.

## Contexto
La guía del sponsor del track (Hack Infra Futuro 2026, correo del 2026-12-05) pone **PayIn y PayOut** (`POST /api/wallet/payout`) como piezas para construir. Pide usar **solo el sandbox**: sin plata real, sin tarjetas reales y sin datos de terceros. El líder lo trata como requerimiento funcional: poder **pagar con la wallet**.

Hasta hoy la regla 1 prohibía cualquier payout o wallet. La investigación previa está en `docs/payku-wallet.md`. Los campos de PayOut para Chile están en `docs/payku-payout-cl.md`.

## Decisión
kuadrAI puede **iniciar un PayOut de Payku desde la wallet de la propia pyme**, únicamente en el **sandbox** (`PAYKU_ENV=development`, `https://des.payku.cl`), y solo si se cumplen **todas** estas condiciones:

1. **Falla cerrado fuera del sandbox.** El adaptador lanza error si `PAYKU_ENV !== "development"`, si la URL base no es la del sandbox o si `enPlataforma()` es verdadero sin la bandera explícita `KUADRAI_PAYOUT_SANDBOX=1`. Llevar PayOut a producción es otra decisión y exige un ADR nuevo y una opinión legal (PSIP / custodia, Ley Fintec).
2. **Solo la persona paga.** No existe tool `pagar`, `transferir` ni `ejecutar_pago` para agentes ni para el LLM. El payout lo ejecuta una Server Action que exige una **firma humana de vida corta**:
   - JWS HS256 con su propia subclave del pepper, de 5 minutos de vida;
   - ligada al uid, al id del pago preparado, al monto y al hash del destinatario;
   - emitida solo con una sesión que tenga **reautenticación reciente** (`auth_time` de menos de 5 minutos);
   - de un solo uso, consumida en una transacción.
3. **Mismas verificaciones que "Pagar en Payku".** Se aplican las 5 verificaciones de la regla 4: servicios confirmados, boleta que calza (y que respalda un solo cobro), riesgo OK sin retención activa (T-42), mandato vigente con firma válida, y segunda aprobación sobre el umbral.
4. **Destinatario verificado.** Los datos bancarios los entrega **el propio receptor** en su cuenta. La pyme nunca los ve: solo ve "Banco ••• 1234". El RUT del titular debe ser el mismo RUT que emitió la boleta (comparado por blind index).
5. **Cifrado.** RUT del titular, nombre del titular y número de cuenta se guardan sellados con **AES-256-GCM** en envelope: una DEK de 32 bytes por campo, envuelta con la KEK (KMS en la nube, KEK local en emuladores), con AAD = uid + ruta del documento.
   - Se descifran solo dentro del adaptador de PayOut, en el servidor, justo antes del request.
   - Nunca van a logs, auditoría, LLM ni navegador.
   - Un blind index HMAC de la cuenta y del RUT permite detectar señales de cuenta mula sin descifrar.
6. **Idempotencia.** El `order` de Payku es el id del pago preparado. Antes de llamar a Payku se reserva un lock en una transacción, porque Payku no documenta idempotencia. Si el resultado es incierto, ese pago queda en estado "incierto" y no se reintenta solo.
7. **Estado.** El estado llega por `url_notify` y se confirma reconsultando `GET /api/payoutv3/{id}`. El webhook nunca basta por sí solo (igual que la regla 3). El pago queda `pagado_por_usuario` solo con `status: success` reconsultado.
8. **Montos y límites.** Montos en enteros CLP; máximo $300.000 por payout mientras la segunda aprobación no esté completa; tope diario por pyme; un primer payout a una cuenta nueva queda limitado.
9. **Auditoría** append-only de cada paso: preparar, firmar, enviar, notificación y reconsulta. Los motivos llevan solo códigos.

## Consecuencias
- La regla 1 de `AGENTS.md` pasa a decir: "kuadrAI no custodia fondos ni paga por cuenta de nadie sin su firma. Única excepción: PayOut en sandbox según ADR-0008".
- `docs/payku.md` §7 permite `POST /api/wallet/payout`, `GET /api/payoutv3/{id}`, `GET /api/wallet`, `GET /api/wallet/list` y `GET /api/banks` solo en sandbox. `withdraw`, escrow y marketplace siguen prohibidos.
- Todo cambio en este flujo pasa por security-auditor y payments-risk.
- **Riesgo:** los campos de PayOut para Chile solo están parcialmente verificados (ver `docs/payku-payout-cl.md`). Hay que confirmarlos en el sandbox antes de la demo.
- **Riesgo legal:** en producción esto se parece a un PSIP (iniciar pagos). Queda fuera de alcance hasta tener una opinión legal.
