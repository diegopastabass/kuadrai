# Comprobante de pago imprimible: contrato para el frontend (T-58)

Constancia de que un cobro **propio** quedó pagado, para imprimir o guardar como PDF desde el navegador. **No es una boleta ni una factura**: kuadrAI no emite documentos tributarios (las facturas y boletas se emiten en el SII). Los datos ya están listos en el carril B; falta la página (carril D).

## Datos

```ts
import { obtenerComprobante, rutaComprobante } from "@/lib/data/cobros/comprobante-servidor";

const c = await obtenerComprobante(params.id); // ComprobanteVista | null
if (!c) notFound();
```

- `obtenerComprobante(id)` exige sesión (sin sesión redirige al login) y devuelve `null` si el cobro no existe, no es del usuario, **no está pagado** (`pagado` o `conciliado`) o el pago **no es firme** (posible pago doble, reembolso, estado inconsistente o una reconsulta fallida). La página responde "no encontrado" en todos esos casos, sin distinguirlos.
- `rutaComprobante(id)` → `/cobros/<id>/comprobante`. Ruta sugerida: `app/(app)/cobros/[id]/comprobante/page.tsx`.
- Tipo `ComprobanteVista` en `lib/data/cobros/comprobante.ts`:

| Campo | Qué mostrar |
|---|---|
| `titulo` | Título de la página e impresión: `Comprobante de pago` o, en demo, `Comprobante de pago SIMULADO` (tal cual, no lo cambies) |
| `referencia` | Referencia del cobro (`KUA-…`), en monoespaciada |
| `asunto` | Qué se cobró |
| `montoClp` | Monto ya formateado (`$18.000`) |
| `verificadoEl` | Rotular **"Pago verificado el"** (`06-12-2026 14:05`, hora de Chile). Es cuándo kuadrAI confirmó el pago, no necesariamente el minuto exacto en que se pagó. Si es `null`, "Fecha de verificación no registrada" |
| `medioTexto` | `Payku`, `Wallet de Payku` o `Pago simulado (demo)` |
| `cobrador` | Nombre visible de la cuenta |
| `pagador` | Rotular **"Pagador (anotado por quien cobra)"**: es texto libre, no un dato verificado. Si es `null`, no mostrar la fila |
| `generadoEl` | "Generado el …" al pie |
| `esDemo` | Si es `true`, marca visible de **DEMO / pago simulado** (también impresa, p. ej. una franja o marca de agua) |
| `avisos` | Mostrar **todos**, en orden, en pantalla y en la impresión. Siempre incluye `AVISO_NO_TRIBUTARIO`; en demo, primero `AVISO_DEMO` |

## Pantalla e impresión

- Un botón "Imprimir o guardar PDF" que llama a `window.print()` (componente cliente chico). Sin librerías de PDF.
- Estilos `@media print`: ocultar el menú lateral, botones y avisos de la app; fondo blanco, texto negro; que quepa en una hoja carta/A4.
- Encabezado con el logo y "Comprobante de pago". **No** usar las palabras "boleta", "factura" ni "documento tributario" como título, ni el logo del SII.
- Enlace desde la lista de cobros (`/cobros`) solo en las filas `pagado` o `conciliado`: "Ver comprobante".
- No agregar el link de pago, el id de Payku ni correos: la vista ya no los trae a propósito.
