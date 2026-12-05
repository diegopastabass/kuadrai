<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logos/concept-1-cuadre/horizontal/kuadrai-logo-concept1-horizontal-reversed.svg">
    <img alt="kuadrAI" src="brand/logos/concept-1-cuadre/horizontal/kuadrai-logo-concept1-horizontal-full-color.svg" width="360">
  </picture>
</h1>

> **Tu plata, cuadrada al toque.**
> Cuadra + AI: un agente que concilia desde el origen, desde la prefactura hasta el pago.

Proyecto para el track **Fintech y Dinero** de la hackathon:

> _Pagarle a alguien empieza con "pásame tus datos" y cobrar termina en una planilla. Haz más fácil y seguro mover y entender la plata._

---

## El problema

Para pequeños negocios y emprendedores en Chile:

- **Cobrar** empieza con un _"pásame tus datos"_ por WhatsApp, con errores de tipeo en el RUT y la cuenta, y sin referencia de qué se está pagando.
- **Conciliar** termina en una planilla: cruzar a mano la cartola del banco con las facturas del SII, abonos parciales, pagos que cubren varias facturas y liquidaciones de Transbank o Mercado Pago descontadas las comisiones.
- **Fraude**: comprobantes de transferencia falsos, pagos duplicados y proveedores que "cambian" su cuenta bancaria.
- Los ERPs concilian **después**, al cierre de mes, y están pensados para el contador, no para el dueño del negocio.

Algunas cifras: hay más de 1,2 millones de mipymes (98,5 % de las empresas); el 58 % de las facturas se paga fuera del plazo legal; y el 74 % de las pymes cobra sin herramientas especializadas.

📄 Perfiles de usuario, mapa del dolor, comparación con alternativas y cómo kuadrai mejora sus vidas: [`docs/problematica.md`](docs/problematica.md)

## La solución

kuadrai **concilia desde el origen**. Cada cobro nace como una **prefactura con un código de referencia**, así que el sistema sabe qué plata espera recibir, de quién y cuánto, incluso antes de que exista la factura. Cuando llega la transferencia, la identificación es casi segura.

Encima de eso funciona un **agente de IA conversacional** que trabaja donde ya está el emprendedor (chat estilo WhatsApp). Concilia solo cuando está seguro, pregunta cuando duda y aprende de cada respuesta.

```
Prefactura ──► Aprobación ──► Factura (DTE) ──► Cobro con huella ──► Pago ──► Conciliado
 (borrador)     (cliente, vía link)  (al aprobar/pagar)   (link / QR)          (cartola)   (automático)
```

## Funcionalidades

### Núcleo (MVP de la hackathon)

| #   | Funcionalidad                        | Descripción                                                                                                                                     |
| --- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Prefactura + link de cobro**       | Se crea por chat o formulario. El cliente aprueba con un clic y copia los datos bancarios sin errores. Incluye una referencia única.            |
| 2   | **Ingesta de cartolas**              | Se sube la cartola en CSV, Excel o PDF de cualquier banco y la IA normaliza el formato.                                                         |
| 3   | **Motor de conciliación explicable** | Matching por RUT, monto, referencia y fecha. Soporta 1:N, N:1 y pagos parciales. Cada match tiene un nivel de confianza y una justificación.    |
| 4   | **Agente conversacional**            | Responde consultas en lenguaje natural (_"¿cuánto me debe Constructora Sur?"_), resuelve casos ambiguos preguntando y guarda reglas aprendidas. |
| 5   | **Verificador de comprobantes**      | OCR de la captura del comprobante y cruce con la cartola real: _"⚠️ este pago no aparece en tu cuenta"_.                                        |

### Extensiones (si da el tiempo)

- **Triple cruce en compras**: prefactura del proveedor ↔ factura recibida (SII) ↔ pago. Detecta sobrecobros, duplicados y cambios de cuenta.
- **Liquidaciones de pasarelas** (Transbank, Mercado Pago, SumUp): bruto, comisión, IVA de la comisión y neto.
- **Cobranza asistida**: recordatorios redactados por el agente, con aprobación humana.
- **Flujo de caja proyectado** a 30 días, usando prefacturas aprobadas y facturas pendientes.

### Niveles de autonomía del agente

| Confianza del match | Acción                                 |
| ------------------- | -------------------------------------- |
| ≥ 95 %              | Concilia automáticamente               |
| 60 – 95 %           | Pregunta al usuario y aprende la regla |
| < 60 %              | Queda para revisión manual             |

Toda acción hacia afuera (enviar mensajes, emitir facturas, marcar pagos) requiere **confirmación humana**.

## Demo (3 minutos)

1. Por chat: _"Prefactura a Constructora Sur por $238.000"_. El agente la crea y la envía.
2. El cliente la aprueba desde el link y se emite la factura (simulada).
3. Llega la transferencia y se concilia sola, con todos los estados en verde.
4. Llega un pago ambiguo: el agente pregunta, el usuario responde y queda una regla aprendida.
5. Un proveedor factura más de lo acordado y kuadrai lo detecta.
6. **Gancho final**: un comprobante falso 🚨.

## Alcance del MVP: real vs. simulado

| Real                                            | Simulado                                                  |
| ----------------------------------------------- | --------------------------------------------------------- |
| Prefactura, link de aprobación y link de cobro  | Emisión de DTE en el SII                                  |
| Ingesta de cartola con IA                       | Registro de Compras y Ventas (datos de ejemplo)           |
| Motor de conciliación y agente con herramientas | Canal WhatsApp (chat web con look de WhatsApp)            |
| Verificador de comprobantes (OCR)               | Llegada de transferencias (botón que inyecta movimientos) |

## Arquitectura (tentativa)

> ⚠️ Stack por confirmar con el equipo. Esta sección se actualizará.

```
┌──────────────┐     ┌──────────────────────────┐     ┌──────────────┐
│  Web app     │────►│  API                     │────►│  PostgreSQL  │
│  (React)     │     │  - Prefacturas / cobros  │     └──────────────┘
│  - Dashboard │     │  - Ingesta de cartolas   │
│  - Chat      │     │  - Motor de conciliación │     ┌──────────────┐
│  - Link de   │     │  - Agente (tool use)     │────►│  LLM API     │
│    cobro     │     └──────────────────────────┘     └──────────────┘
└──────────────┘
```

**Herramientas del agente (borrador):** `buscar_movimientos`, `buscar_facturas`, `crear_prefactura`, `proponer_conciliacion`, `confirmar_conciliacion`, `verificar_comprobante`, `guardar_regla`, `redactar_recordatorio`.

**Modelo de datos (borrador):**

```
Cliente      { id, rut, nombre, email, telefono }
Prefactura   { id, referencia, cliente_id, items[], neto, iva, total,
               estado: borrador → enviada → aprobada → facturada → pagada_parcial → pagada → conciliada,
               factura_folio? }
Movimiento   { id, fecha, monto, descripcion, rut_origen?, nombre_origen?, banco, cartola_id }
Conciliacion { id, movimiento_id, prefactura_id, monto_aplicado, confianza, justificacion,
               origen: auto | usuario | regla }
Regla        { id, patron, cliente_id, creada_por, veces_aplicada }
```

## Cumplimiento legal y seguridad

kuadrai maneja datos financieros de personas reales, así que el diseño parte de la normativa chilena:

- **No tocamos la plata:** mostramos datos de pago y conciliamos. No iniciamos pagos ni custodiamos fondos.
- **Nunca credenciales:** no pedimos claves del banco ni la Clave Tributaria del SII. En el MVP el usuario sube su cartola y los datos del SII son simulados.
- **Minimización hacia el LLM:** RUT, nombres y cuentas se seudonimizan antes de enviarse al modelo.
- **Humano en el circuito:** el agente propone y el usuario confirma toda acción con efectos.
- **Datos de prueba 100 % sintéticos.**

📄 Investigación completa (Ley 21.719, Ley Fintec 21.521, SII, secreto bancario, delitos informáticos): [`docs/marco-legal-chile.md`](docs/marco-legal-chile.md)
🤖 Skill para Claude Code con las reglas operativas: [`.claude/skills/cumplimiento-cl/SKILL.md`](.claude/skills/cumplimiento-cl/SKILL.md)

## Marca

Logo, paleta Gruvbox · Aqua y tokens CSS en [`brand/`](brand/) (guía en [`brand/README.md`](brand/README.md)).
🤖 Skill para Claude Code: [`.claude/skills/marca-kuadrai/SKILL.md`](.claude/skills/marca-kuadrai/SKILL.md)

## Estructura del repo

_Por definir._

## Cómo correrlo

_Por definir._

## Equipo

4 personas · 24 horas · demo funcional.

| Integrante           | Rol             |
| -------------------- | --------------- |
| _Camilo Masfeld_     | Tech Lead       |
| _Maximiliano Garcia_ | FullStack Dev   |
| _Ricardo Contreras_  | Prompt Engineer |
| _Diego Vilches_      | Product Owner   |
