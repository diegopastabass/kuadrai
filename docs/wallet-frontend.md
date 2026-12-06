# Wallet de Payku: trabajo de frontend y diseño

Guía para quien hace la interfaz de "Pagar con wallet" (ADR-0008). El backend
avanza en paralelo. Esta guía fija el contrato, para que la interfaz no tenga
que esperarlo.

Reglas que la interfaz no puede romper (AGENTS.md, regla 1, y ADR-0008):

- Solo sandbox de Payku. Nada de dinero real.
- El pago lo firma una persona. No existe un botón "pagar todo", no hay pago
  automático y ningún agente ni el chat puede disparar un pago.
- Nunca se muestra el RUT del titular ni el número de cuenta completo. Solo se
  muestran el banco y los últimos 4 dígitos.
- El estado `incierto` no se reintenta solo. La interfaz ofrece "Volver a
  consultar" y nunca "Reintentar pago".

## 1. Ya disponible (integrado)

### `/cuenta-cobro`: cuenta para recibir pagos (quien cobra)

- Archivos: `apps/web/src/app/(app)/cuenta-cobro/page.tsx`,
  `formulario-cuenta.tsx` y `boton-revocar-cuenta.tsx`. Son funcionales y
  tienen un diseño básico, listos para rediseñar.
- Acciones (no tocar su firma):
  - `registrarCuentaCobro(previo, entrada)`: se usa con `useActionState`. `entrada` es un objeto plano con `bancoCodigo`, `tipoCuenta`, `numeroCuenta`, `titularNombre` y `titularRut`; ver cómo lo arma `formulario-cuenta.tsx`.
  - `revocarCuentaCobro({ id })`.
- Las dos devuelven `EstadoCuentaCobro`: `inicial`, `ok`, `reautenticar` o
  `error`. El estado `error` puede traer `porCampo`.
- Textos, límites y tipos están en `lib/data/cuenta-cobro/esquemas.ts`
  (`MENSAJES_CUENTA_COBRO`, `ETIQUETAS_TIPO_CUENTA`, `textoCuenta`).
- La lista de bancos está en `lib/data/cuenta-cobro/bancos.ts`.
- Si llega `reautenticar`, se manda a `URL_REAUTENTICAR`, que es el login con
  `next`.
- La entrada en el menú ya existe en `navegacion.tsx`: "Cuenta para recibir
  pagos".

## 2. Por construir: "Pagar con wallet" en `/pagos` (la pyme)

Los tipos, códigos y textos ya están en `apps/web/src/lib/data/wallet/tipos.ts`.
Las acciones de servidor llegan con T-44c en `lib/data/wallet/acciones.ts`, con
esta firma:

```ts
prepararPagoWallet(preparedPaymentId: string): Promise<ResultadoPrepararWallet>
confirmarPagoWallet(firma: string): Promise<ResultadoConfirmarWallet>
reconsultarPagoWallet(payoutId: string): Promise<ResultadoReconsultarWallet>
```

Mientras no existan, se puede simularlas con un mock local que devuelva estos
mismos tipos.

### Flujo

1. **Botón "Pagar con wallet"** en cada pago preparado en estado `listo`, junto
   al botón actual de `/pagos` (`boton-pagar.tsx`). No va en los pagos
   `bloqueado`, `pagado_por_usuario` ni `cancelado`.
2. Al hacer clic se llama a `prepararPagoWallet(id)`.
   - Si responde `ok: false` con el código `requiere_reautenticacion`, se manda
     al login con `next=/pagos` y, al volver, se reabre el flujo.
   - Con cualquier otro código se muestra `mensaje` (ver `MENSAJES_WALLET`).
3. **Modal de firma** con `ResumenPagoWallet`:
   - monto (CLP con separador de miles), quién cobra, banco ••• últimos 4 y tipo
     de cuenta;
   - si `cuentaNueva` es verdadero, un aviso visible ("cuenta registrada hace
     poco");
   - una cuenta regresiva hasta `expiraEn` (5 minutos). Al vencer se deshabilita
     el botón y se ofrece "Revisar de nuevo";
   - un botón principal **"Firmar y pagar"** y otro secundario "Cancelar";
   - una casilla o texto de confirmación explícita (por ejemplo, "Confirmo que
     quiero pagar $X a Y"), para que la firma sea un acto consciente;
   - un solo envío: el botón se deshabilita mientras espera.
4. "Firmar y pagar" llama a `confirmarPagoWallet(resumen.firma)`.
   - `ok: true` muestra el estado del pago (paso 5).
   - `cuenta_cambio` cierra el modal y avisa que hay que aprobar de nuevo.
5. **Estado del pago** (en la fila del pago o en un detalle):
   - etiqueta, detalle y tono según `ESTADOS_PAGO_WALLET[estado]`;
   - mientras `final` sea falso, hay un botón "Volver a consultar" que llama a
     `reconsultarPagoWallet(payoutId)`. Si responde `en_espera`, el botón se
     deshabilita unos segundos;
   - para `incierto`, un aviso destacado de que no se reintenta solo.

### Accesibilidad y marca

- Skill `marca-kuadrai` y componentes Astryx, con WCAG 2.1 AA.
- El modal atrapa el foco, se cierra con Esc y devuelve el foco al botón que lo
  abrió.
- Los cambios de estado se anuncian con `aria-live="polite"`.
- La cuenta regresiva no se anuncia cada segundo: solo al llegar a 1 minuto y al
  vencer.
- El tono de cada estado no depende solo del color: se acompaña con un ícono y
  con texto.

## 3. Fuera del alcance del frontend

Estos archivos los maneja el backend:

- `lib/data/wallet/acciones.ts`, `lib/data/payouts/**`, `lib/data/cuenta-cobro/servidor.ts`
  y `acciones.ts`, y `app/api/payku/**`.
- Firma, reautenticación, topes, idempotencia y reconsulta con Payku.

Si la interfaz necesita un dato que el contrato no trae, se pide agregarlo a
`tipos.ts`; no se lee Firestore desde el cliente.
