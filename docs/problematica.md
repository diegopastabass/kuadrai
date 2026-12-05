# La problemática: por qué kuadrai importa

> *"Pagarle a alguien empieza con 'pásame tus datos' y cobrar termina en una planilla."*
> — descripción del track Fintech y Dinero

---

## En una frase

En Chile, millones de emprendedores y pymes **venden bien, pero no saben con certeza quién les pagó, cuánto les deben ni cuánta plata tienen realmente**. La información está repartida entre el WhatsApp, la app del banco, el portal del SII y una planilla, y cuadrarla les cuesta tiempo, plata y tranquilidad.

## Tres números para el pitch

| | Dato | Fuente |
|---|---|---|
| 🏪 | **+1,2 millones de mipymes**: el 98,5 % de las empresas de Chile y el 48 % del empleo | Ministerio de Economía, mar. 2026 |
| ⏳ | **58 % de las facturas se paga fuera del plazo legal**, con 21,5 días de atraso promedio | Informe *Comportamiento de Pago entre Empresas en Chile 2026* (datos 2025) |
| 🧾 | **74 % de las pymes cobra "a mano"**, sin herramientas especializadas, y 80 % sufre retrasos en sus pagos | Asech y CobranzaOnline (vía Emol) |

---

## 1. ¿Quiénes son?

- **Mipymes formales:** más de 1,2 millones de micro, pequeñas y medianas empresas, el 98,5 % del total, con el 48 % de los empleos (Ministerio de Economía, 2026). Según el INE (RUE 2025), el 71,7 % de las empresas activas está en el tramo micro y el 64,7 % **no tiene trabajadores dependientes**: el dueño hace todo.
- **Microemprendedores:** cerca de **2 millones** de personas, con una informalidad todavía **sobre el 50 %**. En promedio ganan unos **$828.612 al mes** con su negocio (INE, VIII Encuesta de Microemprendimiento 2025). A esa escala, cada hora y cada peso cuentan.
- **Cómo les pagan:** la **transferencia electrónica** es el medio digital dominante entre personas (65 % del valor de los pagos digitales de personas naturales, BCCh 2025), pero **no más del 10 %** de las transferencias interbancarias corresponde a pagos a comercios. El propio Banco Central reconoce "fricciones" para usarla como medio de pago (ISiP 2026). El emprendedor cobra por transferencia porque es gratis e inmediato, pero sin ninguna de las herramientas que trae un medio de pago "de comercio".

**Usuario objetivo de kuadrai:** el **dueño o dueña de una micro o pequeña empresa**, formal o en proceso de formalizarse, que cobra principalmente por transferencia o factura y que **hace su propia administración** o la comparte con un contador externo.

---

## 2. Perfiles de usuario

> Son perfiles **ilustrativos** (personas compuestas), construidos a partir de los datos de este documento. No son personas reales. Durante la hackathon conviene validarlos con 3 a 5 conversaciones reales (ver sección 7).

### 👩‍🎨 Camila, 31 años. Vende por Instagram
**Negocio:** cerámica y talleres. Persona natural con inicio de actividades; emite boletas.
**Cómo cobra:** *"Pásame tus datos"* → manda su RUT, banco, tipo y número de cuenta, y correo por WhatsApp, decenas de veces a la semana. El cliente le envía la captura del comprobante.

**Sus dolores:**
- 😰 **¿Me pagaron de verdad?** Antes de despachar abre la app del banco y busca el abono entre todos sus movimientos. Ya circulan apps que generan comprobantes falsos idénticos a los del banco (alerta de PDI y BancoEstado, 2025), y el propio banco advierte que el comprobante por sí solo no prueba el pago.
- 🔀 **¿De quién es esta plata?** Llegan $18.000 de "M. GONZALEZ" y no sabe si es el taller del sábado o la taza del martes. Le escribe a tres clientas para preguntar.
- 💸 **Mezcla la plata personal con la del negocio** en la misma cuenta. A fin de mes no sabe cuánto ganó.
- ⌨️ **Errores de tipeo:** clientes que transfieren a un número de cuenta equivocado o con el RUT mal escrito.

### 👷 Rodrigo, 45 años. Empresa de mantención (SpA, 6 trabajadores)
**Negocio:** mantención eléctrica para edificios y dos clientes grandes.
**Cómo cobra:** manda una **prefactura por correo** (PDF hecho en Word). Espera que la aprueben, emite la factura y espera el pago, que a veces llega en abonos, a veces junta tres facturas y a veces no llega.

**Sus dolores:**
- ⏳ **Le pagan tarde.** Casi la mitad de las facturas de pymes se paga a más de 30 días (Xepelin, 2026), aunque la Ley 21.131 fija 30 días como regla.
- 📉 **La liquidez lo ahoga:** fue la principal dificultad de las pymes en 2024 para el 58,4 % de los encuestados (Xepelin). Vende, pero el 30 tiene que pagar sueldos y la plata no ha llegado.
- 🧩 **Pagos que no calzan:** el cliente grande paga $1.428.000 por tres facturas menos una retención, sin decir cuáles. Rodrigo pasa la tarde del viernes cuadrando la cartola con una planilla.
- 📬 **Cobranza incómoda:** no sabe con certeza qué está pendiente, así que no se atreve a cobrar por miedo a equivocarse con un buen cliente.
- 🧾 **Prefactura rechazada = IVA pagado de más:** si emite la factura antes de que el cliente apruebe y después la rechazan, ya generó un débito de IVA y un trámite extra.

### 👩‍💼 Paula, 38 años. Contadora independiente con 18 pymes
**Cómo trabaja:** cada mes pide las cartolas a sus clientes (cada banco con un formato distinto), descarga el Registro de Compras y Ventas del SII y concilia en Excel.

**Sus dolores:**
- 🗂️ **Formatos distintos** de cada banco, y PDF que hay que copiar a mano.
- ❓ **"¿Esta transferencia de qué es?"**: decenas de mensajes al mes a sus clientes por movimientos sin glosa.
- ⏰ **Todo se concentra a fin de mes**, cuando ya es tarde para cobrar lo atrasado o detectar un error.
- 🔐 **Le piden la clave del SII y del banco** para "hacerlo más rápido". Sabe que no corresponde (el SII ofrece el Mandatario Digital), pero es lo que hace todo el mundo.

---

## 3. Mapa del dolor: el ciclo de cobro hoy

| Etapa | Qué pasa hoy | Consecuencia |
|---|---|---|
| **1. Acordar** el monto | Prefactura en Word o PDF por correo, o un mensaje de WhatsApp | Sin trazabilidad. Las versiones se pierden y los montos se discuten |
| **2. Facturar** | Emitir el DTE en el portal del SII o en otro sistema, desconectado del acuerdo | Facturas que no coinciden con lo acordado; rechazos con IVA ya generado |
| **3. Pedir el pago** | *"Pásame tus datos"*: datos bancarios copiados a mano | Errores de tipeo y transferencias sin referencia ni glosa |
| **4. Recibir** | Una captura del comprobante por WhatsApp | Riesgo de **comprobantes falsos**; hay que revisar la app del banco cada vez |
| **5. Conciliar** | Cruzar la cartola con las facturas en Excel, a fin de mes | Horas de trabajo manual; abonos parciales y pagos agrupados que no calzan |
| **6. Cobrar lo pendiente** | Recordatorios manuales e incómodos, si alguien se acuerda | El 58 % de las facturas se paga fuera de plazo; el negocio financia a sus clientes |
| **7. Entender** la plata | "Creo que me alcanza…" | Decisiones a ciegas, problemas de liquidez y estrés |

**La raíz del problema:** en todo el ciclo **no hay un identificador común** que conecte el acuerdo, la factura, el pago y el abono en el banco. Cada etapa vive en un sistema distinto, y la persona tiene que hacer de "pegamento" con su memoria y una planilla.

---

## 4. Por qué las soluciones actuales no bastan

| Alternativa | Lo que resuelve | Lo que no resuelve |
|---|---|---|
| **Excel o planillas** | Flexible y gratis | Todo es manual, se descuadra y depende de una sola persona |
| **App del banco** | Ver los movimientos | No sabe qué factura corresponde a cada abono ni quién debe qué |
| **ERP o software contable** | Contabilidad formal, cumplimiento tributario | Concilia **después**, al cierre de mes. Está pensado para el contador, tiene curva de aprendizaje y no ayuda en el momento del cobro |
| **Contador externo** | Cumplimiento y orden | Llega tarde (fin de mes), cuesta caro y también necesita preguntarle al dueño |
| **Pasarelas de pago** (link de pago o POS) | Cobro con referencia automática | Cobran comisión y el cliente B2B no las usa; las liquidaciones netas generan su propio problema de conciliación |

**El espacio libre:** ninguna alternativa **conecta el cobro con la conciliación en tiempo real** para quien no es contador, usando la transferencia gratuita que ya usan todos.

---

## 5. Cómo kuadrai mejora sus vidas

### La idea central
kuadrai **pone el identificador común desde el inicio**. Cada cobro nace como una **prefactura con referencia**. Así, cuando llega la plata, el sistema sabe de qué es. Encima de eso, un **agente de IA conversacional** hace el trabajo de pegamento que hoy hace la persona: pregunta solo cuando duda y aprende de cada respuesta.

### Antes y después

| | Antes | Con kuadrai |
|---|---|---|
| **Camila** | Manda sus datos 30 veces a la semana y revisa la app del banco antes de cada despacho | Comparte **un link** con monto y referencia. Cuando el pago llega, kuadrai le avisa *"✅ Pagó María, taller del sábado"*. Si le mandan un comprobante que no aparece en su cuenta: *"⚠️ Este pago no ha llegado, no despaches"* |
| **Rodrigo** | Prefacturas en Word, pagos agrupados que no calzan y la tarde del viernes con la planilla | La prefactura se aprueba con un clic, **se concilia sola** cuando llega el pago (aunque cubra tres facturas o sea un abono) y el agente le avisa *"Constructora Sur tiene $640.000 vencidos hace 12 días, ¿le mando un recordatorio?"* |
| **Paula** | 18 cartolas en formatos distintos y mensajes de "¿esto qué es?" | Sus clientes suben la cartola y la IA la normaliza. Le llega lo que ya está conciliado, y **solo las dudas** pasan por ella, con contexto |

### Las cuatro mejoras concretas

1. **⏱️ Recuperar tiempo.** Las horas de conciliación manual pasan a ser minutos de confirmación. El dueño vuelve a dedicarse a su negocio.
2. **💰 Cobrar más y antes.** Saber exactamente qué está pendiente hace posible cobrar a tiempo y sin miedo a equivocarse. Menos días de atraso es más caja.
3. **🛡️ Vender sin miedo.** Cada comprobante se verifica contra el abono real antes de entregar, y se detecta si un proveedor cambió su cuenta bancaria. Menos estafas.
4. **🧘 Entender su plata.** Preguntas en lenguaje natural (*"¿me alcanza para los sueldos del 30?"*, *"¿quién me debe más?"*) con respuestas basadas en datos reales, no en intuición.

### Por qué esto es "más fácil y seguro mover y entender la plata"

| El track pide | kuadrai responde |
|---|---|
| **Más fácil** | Un link en lugar de "pásame tus datos"; conciliación automática en lugar de la planilla; un chat en lugar de pantallas contables |
| **Más seguro** | Verificación de comprobantes, alertas de fraude, cero credenciales bancarias y datos seudonimizados hacia la IA (ver [`marco-legal-chile.md`](marco-legal-chile.md)) |
| **Mover la plata** | Pagar es más simple: datos correctos con un toque y una referencia automática |
| **Entender la plata** | Estado en tiempo real de lo acordado, facturado, cobrado y conciliado, más un agente que responde preguntas |

---

## 6. Propuesta de valor

**Para** emprendedores y pymes chilenas que cobran por transferencia y factura,
**que** pierden tiempo, plata y tranquilidad cuadrando pagos a mano,
**kuadrai es** un agente de conciliación que conecta la prefactura, el cobro y el banco desde el origen,
**que** les dice en tiempo real quién pagó, quién debe y cuánta plata tienen realmente.
**A diferencia de** los ERPs y las planillas, que concilian a fin de mes y están hechos para contadores,
**kuadrai** concilia en el momento, conversa en lenguaje simple y protege contra fraudes.

---

## 7. Hipótesis a validar durante la hackathon

Con 3 a 5 conversaciones de 10 minutos con emprendedores o contadores (familiares, amigos, otros equipos) el pitch se vuelve mucho más sólido. Una cita real vale más que cualquier estadística.

| # | Hipótesis | Pregunta para validarla |
|---|---|---|
| H1 | La conciliación les toma varias horas al mes | *"¿Cuánto tiempo te toma saber quién te pagó y quién te debe?"* |
| H2 | Han recibido (o temen recibir) comprobantes falsos | *"¿Alguna vez te mandaron un comprobante y la plata no llegó?"* |
| H3 | Los pagos sin referencia los obligan a preguntar | *"¿Te ha llegado plata sin saber de qué era? ¿Qué hiciste?"* |
| H4 | No cobran a tiempo por no tener claridad | *"¿Sabes ahora mismo cuánto te deben y desde cuándo?"* |
| H5 | Confiarían en un agente si ellos confirman las acciones | *"¿Dejarías que una app concilie sola? ¿Y si te pregunta antes?"* |

**Métricas para mostrar en la demo:**
- % de movimientos conciliados automáticamente;
- tiempo para conciliar un mes de cartola (manual vs. kuadrai);
- comprobantes falsos detectados en el escenario de prueba.

---

## Fuentes

- Ministerio de Economía, *Mipymes y emprendimiento* (mar. 2026): https://www.economia.gob.cl/wp-content/uploads/2026/02/10-03-26-mipymes-y-emprendimiento.pdf
- INE, *Estadísticas experimentales del RUE: estructura y demografía de empresas*: https://www.ine.gob.cl/docs/default-source/estadisticas-experimentales-rue/rue-demografia-de-empresas.html
- INE, *En Chile hay cerca de 2 millones de personas microemprendedoras* (VIII EME, dic. 2025): https://www.ine.gob.cl/sala-de-prensa/prensa/general/noticia/2025/12/10/en-chile-hay-cerca-de-2-millones-de-personas-microemprendedoras
- DF, informalidad de microemprendedores sobre 50 %: https://www.df.cl/economia-y-politica/laboral-personas/encuesta-del-ine-revela-que-hay-casi-2-millones-de-microemprendedores-en
- Pauta, ingreso promedio de microemprendedores: https://www.pauta.cl/economia/2025/12/10/en-chile-casi-2-millones-de-personas-son-microemprendedores-y-mas-de-la-mitad-trabaja-de-manera-informal.html
- Banco Central, *Informe de Sistemas de Pago 2026* (resumen): https://www.bcentral.cl/contenido/-/detalle/resumen-informe-de-sistemas-de-pago-2026
- Chócale, *Pagos digitales crecen 18 %* (ISiP 2025): https://chocale.cl/2025/08/informe-sistemas-de-pago-banco-central-crecimiento-pagos-digitales-record-en-chile/
- Emol, pago de facturas y comportamiento de pago 2026: https://www.emol.com/noticias/Economia/2026/10/14/1214079/pago-de-facturas.html
- DF, *¿En qué quedó el plazo de 30 días?*: https://www.df.cl/economia-y-politica/macro/en-que-quedo-el-plazo-de-30-dias-las-pymes-aun-resienten-retrasos-en-los
- Emol, sistemas de cobranza en pymes (Asech y CobranzaOnline): https://www.emol.com/noticias/Economia/2024/11/05/1147610/sistemas-de-cobranza-pymes.html
- Emol, sondeo Xepelin a pymes (liquidez y cobranza): https://www.emol.com/noticias/Economia/2025/04/30/1164979/sondeo-startup-xepelin.html
- CNN Chile, PDI alerta por comprobantes de transferencia falsos: https://www.cnnchile.com/servicios/pdi-alerta-nuevo-mecanismo-estafa-comprobantes-transferencia-falsos/
- 24 Horas, BancoEstado sobre comprobantes falsos: https://www.24horas.cl/te-sirve/bancoestado/asi-funciona-la-estafa-con-comprobantes-de-transferencias-falsos-pdi
- Emol, estafas digitales a pymes (nov. 2026): https://www.emol.com/noticias/Economia/2026/11/04/1216133/evitar-estafas-digitales-pymes.html

> Nota metodológica: las cifras vienen de fuentes con metodologías distintas (oficiales, gremiales y de empresas privadas). En el pitch conviene citar la fuente junto a cada número. Los datos de Xepelin, Asech y CobranzaOnline vienen de encuestas o bases propias de esas empresas, no de estadísticas oficiales.
