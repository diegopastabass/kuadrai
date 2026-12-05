---
name: tributario-cl
description: Reglas tributarias chilenas para kuadrAI — tipos de DTE (33, 34, 39, 41, 52, 56, 61, 110–112), BHE vs BTE, tabla de retención de honorarios por año (Ley 21.133), quién retiene, PPM y bolsa de impuestos, plazos de F29 y Operación Renta, feriados. Úsala al escribir el conector SII, el cálculo bruto/retención/líquido, el copiloto tributario, la cinta de servicios, el cruce boleta vs días confirmados o cualquier texto que explique impuestos.
---

# Tributario Chile (para código)

Detalle y fuentes: `docs/tributario-cl.md`. No es asesoría tributaria: los casos dudosos dicen "revísalo con tu contador".

## Tablas de configuración (con fuente en el código)
- `RETENCION_HONORARIOS` = { 2025: 0.145, 2026: 0.1525, 2027: 0.16, 2028: 0.17 } — Ley 21.133, https://www.sii.cl/destacados/boletas_honorarios/aumento_gradual.html. Guárdalas como **puntos básicos** enteros (1525) para no usar float en el cálculo.
- `PLAZOS`: F29 día 12 (día 20 si es electrónico con BHE/facturación), Operación Renta 1–30 de abril.
- `FERIADOS_CL` por año (ver doc; fuente secundaria, confirmar con BCN).

## Cálculos (enteros CLP)
- Desde bruto: `retencion = round(bruto × bp / 10000)`, `liquido = bruto − retencion`. Ej. 2026: 100.000 → 15.250 → 84.750.
- Desde líquido deseado: `bruto = ceil(liquido × 10000 / (10000 − bp))`, luego recalcula retención y líquido y muestra ambos.
- Muestra siempre la fórmula, la tasa y el año usado.

## Quién retiene
- Receptor persona jurídica o contribuyente con contabilidad → **retiene**; el freelancer recibe el líquido; la pyme paga la retención en su F29 del mes siguiente.
- Receptor persona natural sin contabilidad → **no retiene**; el freelancer recibe el bruto y paga el mismo % como PPM en su F29 (hasta el día 20) → aparta ese monto en la **bolsa de impuestos**.
- Prestador sin inicio de actividades → la pyme emite **BTE** y retiene.

## DTE
33 factura · 34 exenta · 39 boleta · 41 boleta exenta · 52 guía · 56 ND · 61 NC · 110 factura exportación · 111/112 ND/NC exportación. Invoices extranjeras no son DTE: moneda + tipo de cambio de la fecha con su fuente; IVA a servicios digitales extranjeros = "a revisar con el contador".

## Nunca
Pedir clave tributaria o certificado, scrapear sii.cl, emitir boletas a nombre del usuario. Se guía la emisión con datos prellenados y deep link a sii.cl.
