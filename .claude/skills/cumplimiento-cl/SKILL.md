---
name: cumplimiento-cl
description: Guía de cumplimiento legal chileno para kuadrai. Cubre datos personales (Ley 19.628 / Ley 21.719), acceso a datos bancarios de pymes (Ley Fintec 21.521, secreto bancario) y acceso al SII (Clave Tributaria, Mandatario Digital, RCV, DTE). Úsala siempre que vayas a escribir, revisar o diseñar código, esquemas de base de datos, prompts o herramientas del agente IA que toquen RUT, nombres, emails, teléfonos, cartolas, movimientos bancarios, números de cuenta, comprobantes de transferencia, facturas, prefacturas, credenciales de bancos o del SII, integraciones con Fintoc u otros agregadores, logs o datos de prueba. Úsala también cuando alguien proponga hacer scraping de un banco o del SII, pedir la clave al usuario, enviar datos a un LLM, iniciar pagos, enviar mensajes automáticos o guardar archivos subidos por usuarios, aunque no mencione "cumplimiento" ni "legal".
---

# Cumplimiento legal en Chile para kuadrai

kuadrai concilia la plata de pymes chilenas: lee cartolas, cruza facturas del SII, genera prefacturas y links de cobro, y usa un agente de IA. Eso significa que maneja **datos financieros de personas reales**, la categoría que la ley chilena trata con más cuidado.

Si un tercero ve la cartola de una pyme, sabe quién le paga, cuánto y cuándo. Si se filtra, la Ley 21.719 obliga a avisar a la Agencia de Protección de Datos Personales **y a cada persona afectada**. Esta skill existe para que el código nazca seguro y no haya que parcharlo después.

El detalle legal, con artículos y fuentes, está en [`docs/marco-legal-chile.md`](../../../docs/marco-legal-chile.md). Léelo cuando necesites justificar una decisión o citar una norma. Lo de abajo es lo operativo.

> No es asesoría legal. Ante una duda real sobre la ley, déjala anotada como `// TODO(legal): …` y avísale al equipo en vez de inventar una interpretación.

## Contexto normativo en una línea por norma

- **Ley 21.719** (datos personales): rige desde el **15-10-2027**, postergada por la Ley 21.855. Hasta entonces rige la Ley 19.628. Diseñamos con el estándar nuevo porque es hacia donde va todo y porque el MVP debe sobrevivir a esa fecha.
- **Ley 21.521** (Fintec): el acceso regulado a datos bancarios será vía el Sistema de Finanzas Abiertas (proyectado para julio de 2027), con consentimiento específico, con plazo y revocable. **Iniciar pagos exige registro en la CMF.**
- **SII:** la Clave Tributaria es personal. El mecanismo oficial para que un tercero actúe es el **Mandatario Digital**. No hay API pública oficial del RCV.
- **Ley 21.459** (delitos informáticos): acceder a un sistema sin autorización, o excediéndola, es delito.

## Las 8 reglas

### 1. No tocar la plata
kuadrai **muestra** datos de pago y **concilia**. No inicia transferencias, no custodia fondos y no ejecuta pagos a nombre del usuario.

*Por qué:* iniciar pagos a nombre de alguien exige registro como Proveedor de Servicios de Iniciación de Pagos ante la CMF (Ley 21.521, art. 20). Custodiar fondos nos expondría a obligaciones de la UAF.

*En código:*
- No crees endpoints ni tools del agente del tipo `transferir`, `pagar` o `ejecutar_pago`.
- El link de cobro muestra los datos para que **quien paga** transfiera desde su propio banco.

### 2. Nunca credenciales de terceros
No pidas, transmitas, guardes ni loguees claves bancarias, la Clave Tributaria del SII, coordenadas, tokens de segundo factor ni claves de certificados digitales.

*Por qué:*
- Viola los términos de los bancos y expone al usuario a fraude.
- Puede configurar acceso ilícito si se excede lo autorizado (Ley 21.459).
- Choca con el deber de seguridad (Ley 21.719, art. 14 quinquies).

*Qué hacer en su lugar (de mejor a peor):*

| Fuente | MVP (hackathon) | Producción |
|---|---|---|
| Movimientos bancarios | El usuario **sube su cartola** (CSV, Excel o PDF) | Agregador con contrato de encargo y, desde 2027, SFA como PSBI |
| Facturas del SII (RCV) | **Datos simulados** o RCV descargado por el usuario | Proveedor autorizado con contrato, o Mandatario Digital |
| Emisión de DTE | **Simulada** | Proveedor de facturación certificado |

Si alguien del equipo propone hacer scraping del portal del banco o del SII con la clave del usuario, no lo implementes de inmediato. Explica el riesgo, propone la alternativa de la tabla y deja la decisión al equipo.

### 3. Minimizar y seudonimizar lo que va al LLM
Cada llamada a una API de LLM fuera de Chile es un tratamiento por encargado (art. 15 bis) y una **transferencia internacional** de datos (art. 27). Envía solo lo que el modelo necesita para razonar.

- Reemplaza RUT, nombres, emails, teléfonos y números de cuenta por **tokens estables** (`PERSONA_014`, `RUT_014`, `CUENTA_003`) antes del prompt, y resuélvelos de vuelta en el backend.
- Los montos, fechas y glosas genéricas sí pueden ir: son lo que el modelo necesita para conciliar.
- No envíes la cartola completa si basta con los movimientos candidatos.
- Las imágenes de comprobantes con datos personales visibles se procesan con OCR, y al LLM le llega el texto seudonimizado cuando sea posible.

```ts
// Patrón: seudonimizar antes de llamar al LLM y re-hidratar la respuesta.
const vault = new PseudonymVault();          // mapa token <-> valor real, vive solo en el backend
const safe = vault.pseudonymize(movimientos, ['rut', 'nombre', 'cuenta', 'email']);
const respuesta = await agente.run({ movimientos: safe });
const final = vault.rehydrate(respuesta);    // los tokens vuelven a datos reales solo para mostrar al usuario
```

### 4. Humano en el circuito para todo lo que tenga efectos
El agente **propone** y el usuario **confirma**:
- marcar una conciliación como definitiva cuando la confianza es menor al umbral;
- enviar recordatorios o mensajes;
- "emitir" facturas;
- guardar reglas aprendidas.

*Por qué:* el titular tiene derecho a oponerse a decisiones automatizadas que lo afecten significativamente (art. 8 bis). Además, en un producto de plata la confirmación genera confianza.

*En código:* las tools con efectos devuelven una **propuesta** (`status: 'pending_confirmation'`) y la acción solo se ejecuta tras una confirmación explícita del usuario, registrada en auditoría.

### 5. Consentimiento granular, con plazo y revocable
Cuando el usuario conecta una fuente de datos (banco, SII o subida de cartolas), registra:
- **qué** datos;
- **para qué** finalidad;
- **hasta cuándo**;
- **cuándo** lo otorgó.

Debe poder revocarlo, y al revocarlo se corta el acceso (Ley 21.521, arts. 23 y 24; Ley 21.719, art. 12).

```ts
// Modelo mínimo sugerido
Consentimiento { id, usuarioId, fuente: 'cartola' | 'sii' | 'agregador',
                 alcance: string[], finalidad: string, otorgadoEn: Date,
                 expiraEn: Date, revocadoEn?: Date }
```

### 6. Datos de terceros: solo para conciliar
La cartola trae el RUT y el nombre de **quien le pagó a la pyme**. Esas personas no son nuestros usuarios. Los tratamos por interés legítimo (art. 13 d), lo que exige:
- usarlos **solo** para conciliar;
- no enriquecerlos, no perfilarlos y no venderlos;
- no cruzarlos entre pymes distintas.

*En código:*
- Aislamiento por tenant: cada consulta filtra por `empresaId`.
- Nada de tablas globales de "personas" que mezclen datos de varias pymes.

### 7. Seguridad por defecto
- **Cifrado:** HTTPS siempre. Cifra en reposo las columnas sensibles (RUT, número de cuenta, email y teléfono de terceros) cuando la base lo permita.
- **Logs sin datos personales:** no loguees bodies de requests, prompts completos ni respuestas del LLM sin redactar. Usa un redactor de RUT, emails y cuentas en el logger.
- **Secretos en `.env`:** nunca en el repo. Mantén `.env.example` con valores falsos.
- **Archivos subidos** (cartolas, comprobantes): guárdalos fuera del directorio público, con URLs firmadas y expiración, y bórralos cuando ya no se necesiten.
- **Auditoría:** registra quién accedió a qué y quién confirmó qué acción. Ante un incidente, la ley exige **probar** qué medidas existían (art. 14 quinquies).
- **Privacidad por defecto:** si un campo no se usa para conciliar, no lo guardes.

### 8. Datos de prueba siempre sintéticos
En la hackathon **no se usan datos reales**: ni cartolas propias, ni RUT de personas reales, ni facturas reales del SII.
- Genera RUT ficticios con dígito verificador válido, nombres inventados y empresas ficticias.
- Las fixtures van en `seed/` o `fixtures/` y se identifican claramente como ficticias.

## Clasificación rápida de datos en kuadrai

| Dato | Sensibilidad | Tratamiento |
|---|---|---|
| Clave bancaria, Clave Tributaria, PIN, 2FA, clave del certificado | 🚫 Prohibido | No se pide ni se guarda |
| Número de cuenta, RUT y nombre de terceros, comprobantes | 🔴 Alta (financiero) | Cifrar, seudonimizar hacia el LLM, retención limitada, aviso a titulares si hay brecha |
| Movimientos de la cartola, facturas, prefacturas | 🟠 Media-alta | Aislamiento por tenant, auditoría, no loguear |
| Datos de la empresa (razón social, giro) | 🟡 Media | Normal; ojo con persona natural con giro (es dato personal) |
| Montos y fechas agregados y anonimizados | 🟢 Baja | Pueden usarse para métricas |

## Señales de alerta en código o en el diseño

Si ves algo de esto, detente y aplica las reglas de arriba:
- campos como `password`, `clave`, `claveSii`, `bankPassword` o `coordenadas` en modelos, formularios o requests;
- Puppeteer, Playwright o Selenium apuntando a dominios de bancos o a `sii.cl` con credenciales del usuario;
- prompts que interpolan objetos completos de la base de datos (`JSON.stringify(cliente)`);
- `console.log(req.body)`, o logs del prompt o de la respuesta completa del LLM;
- tools del agente que envían mensajes, emiten documentos o mueven dinero sin un paso de confirmación;
- consultas sin filtro por `empresaId`;
- archivos subidos servidos desde una carpeta pública;
- datos reales en seeds, tests o capturas de la demo.

## Al terminar una tarea que tocó datos

Revisa rápidamente:
1. ¿Qué datos personales entran, dónde se guardan y quién los ve?
2. ¿Algo llega al LLM sin seudonimizar? ¿Es necesario?
3. ¿Hay alguna acción con efectos sin confirmación humana?
4. ¿Quedó algún dato personal en logs, errores o respuestas de la API?
5. ¿Los datos de prueba son ficticios?

Si una respuesta no es satisfactoria, corrígela o déjala como `TODO(legal)` / `TODO(seguridad)` visible, y menciónala en tu resumen al usuario.
