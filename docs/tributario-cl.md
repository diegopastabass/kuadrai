# Reglas tributarias para kuadrAI (referencia, no asesoría)

> Investigado el 2026-12-05. **[NO VERIFICADO]** = sin fuente oficial confirmada. Los valores van a tablas de configuración con su fuente, no repartidos por el código.

## Tipos de DTE
Fuente: SII, Formato DTE v2.5 — https://www.sii.cl/factura_electronica/factura_mercado/formato_dte_202602.pdf

| Código | Nombre | Uso |
|---|---|---|
| 33 | Factura Electrónica | Venta/servicio afecto entre contribuyentes |
| 34 | Factura No Afecta o Exenta Electrónica | Exento o no afecto |
| 39 | Boleta Electrónica | Venta afecta a consumidor final |
| 41 | Boleta Exenta Electrónica | Venta exenta a consumidor final |
| 52 | Guía de Despacho Electrónica | Traslado |
| 56 | Nota de Débito Electrónica | Aumenta un documento |
| 61 | Nota de Crédito Electrónica | Anula o rebaja un documento |
| 110 | Factura de Exportación Electrónica | Exportaciones |
| 111 | Nota de Débito de Exportación Electrónica | |
| 112 | Nota de Crédito de Exportación Electrónica | |

## BHE vs BTE
- **BHE**: la emite el prestador (persona natural con inicio de actividades, art. 42 N°2 LIR), al recibir el pago y máximo 90 días después. https://www.sii.cl/ayudas/nuevos_contribuyentes/boleta-honorarios.html
- **BTE**: la emite **quien contrata** (contribuyente de 1ª categoría con contabilidad) cuando el prestador no puede emitir BHE (p. ej. sin inicio de actividades). Quien emite la BTE retiene. https://www.sii.cl/preguntas_frecuentes/renta/001_002_1417.htm

## Retención de honorarios (Ley 21.133)
| 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | **2026** | **2027** | **2028** |
|---|---|---|---|---|---|---|---|---|---|
| 10 % | 10,75 % | 11,5 % | 12,25 % | 13 % | 13,75 % | 14,5 % | **15,25 %** | **16 %** | **17 %** |

Ejemplo SII: $100.000 bruto → retención $15.250 → líquido $84.750. Fuentes: https://www.sii.cl/destacados/boletas_honorarios/aumento_gradual.html · https://www.sii.cl/preguntas_frecuentes/declaracion_renta/001_140_7297.htm

## Quién retiene
- Obligados (art. 74 N°2 LIR): instituciones fiscales/semifiscales, municipalidades, personas jurídicas, contribuyentes de 1ª categoría con contabilidad. Declaran y pagan en su F29 del mes siguiente.
- Receptor sin obligación (p. ej. persona natural sin contabilidad): BHE "sin retención" → el **emisor** paga el mismo % como **PPM** en su F29, hasta el día 20 del mes siguiente. → "bolsa de impuestos" de kuadrAI.

## Plazos
- F29: día 12 del mes siguiente; **día 20** si declara y paga por internet siendo facturador electrónico o emisor de BHE; sin movimiento hasta el 28. Si cae en inhábil, pasa al hábil siguiente. https://www.sii.cl/preguntas_frecuentes/impuestos_mensuales/001_130_1060.htm
- Operación Renta (F22): 1 al 30 de abril (abril 2027 → año comercial 2026).
- [NO VERIFICADO] vencimiento exacto DDJJ 1879 en 2027; fecha de devolución de mayo.

## RUT (módulo 11)
Dígitos de derecha a izquierda × serie 2..7 (cíclica), sumar, DV = 11 − (suma mod 11); 11 → 0, 10 → K. Ej.: 12.345.678 → suma 138 → DV 5. Implementado en `packages/shared/src/rut.ts`. [NO VERIFICADO en página del SII; es el estándar público.]

## Feriados legales (tabla configurable)
[NO VERIFICADO EN FUENTE OFICIAL — fuente secundaria https://www.feriados.cl; confirmar con BCN/Diario Oficial]

- **2026**: 1-ene, 3-abr, 4-abr, 1-may, 21-may, 21-jun, 29-jun, 16-jul, 15-ago, 18-sep, 19-sep, 12-oct, 31-oct, 1-nov, 8-dic, 25-dic.
- **2027**: 1-ene, 26-mar, 27-mar, 1-may, 21-may, 21-jun, 28-jun, 16-jul, 15-ago, 17-sep, 18-sep, 19-sep, 11-oct, 31-oct, 1-nov, 8-dic, 25-dic.

## Formatos descargables
- RCV CSV: [NO VERIFICADO] separador `;`, columnas tipo `Nro; Tipo Doc; Tipo Compra; RUT Proveedor; Razon Social; Folio; Fecha Docto; …; Monto Exento; Monto Neto; Monto IVA Recuperable; …; Monto Total`. **Validar con un archivo real antes de escribir el parser.**
- Listados de BHE emitidas/recibidas: informes diario/mensual/anual descargables (https://www.sii.cl/boleta_honorarios/consultas.htm). [NO VERIFICADO] columnas exactas y formato.
