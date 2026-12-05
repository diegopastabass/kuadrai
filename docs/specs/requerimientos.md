# Documento de Requerimientos de Software (SRS) — kuadrAI

> **Tu plata, cuadrada al toque.**

| Campo | Valor |
|---|---|
| Versión | 0.1 (borrador: fases 0 y 1) |
| Fecha | 2026-12-05 |
| Estado | En construcción. Las secciones marcadas ⏳ se completan en la fase indicada |
| Base | ISO/IEC/IEEE 29148, adaptada a un MVP de hackathon de 24 h |
| Dueño | Líder de integración (carril A). Cambios de alcance: ver §1.5 |

## Índice

1. [Introducción](#1-introducción)
2. [Descripción general](#2-descripción-general)
3. [Requerimientos funcionales](#3-requerimientos-funcionales) ⏳ fases 2–4
4. [Requerimientos no funcionales](#4-requerimientos-no-funcionales) ⏳ fase 5
5. [Requerimientos de arquitectura (SOLID)](#5-requerimientos-de-arquitectura-solid) ⏳ fase 5
6. [Requerimientos de datos](#6-requerimientos-de-datos) ⏳ fase 6
7. [Interfaces externas](#7-interfaces-externas) ⏳ fase 6
8. [Requerimientos legales y regulatorios](#8-requerimientos-legales-y-regulatorios) ⏳ fase 7
9. [Verificación y aceptación](#9-verificación-y-aceptación) ⏳ fase 7
10. [Anexos](#10-anexos) ⏳ fase 7

---

## 0. Convenciones del documento

### 0.1 Identificadores

| Prefijo | Qué identifica | Ejemplo |
|---|---|---|
| `E-nn` | Épica (agrupa historias de un mismo objetivo) | `E-04` |
| `HU-<MOD>-nn` | Historia de usuario | `HU-HON-02` |
| `RF-<MOD>-nn` | Requerimiento funcional | `RF-CON-05` |
| `RNF-<CAT>-nn` | Requerimiento no funcional | `RNF-SEG-03` |
| `RA-nn` | Requerimiento de arquitectura | `RA-04` |
| `RD-nn` | Requerimiento de datos | `RD-02` |
| `RL-nn` | Requerimiento legal o regulatorio | `RL-01` |
| `CA-nn` | Caso de abuso (prueba negativa) | `CA-03` |

Los identificadores no se reutilizan: si un requerimiento se elimina, su ID queda marcado como ~~retirado~~.

### 0.2 Siglas de módulo

| Sigla | Módulo | Sección |
|---|---|---|
| HOY | Plan de acción "Hoy" | 3.1 |
| COB | Prefacturas y cobros (Payku PayIn) | 3.2 |
| CAR | Ingesta de cartolas | 3.3 |
| CON | Conciliación ("Modo cuadre") | 3.4 |
| HON | Servicios a honorarios freelancer ↔ pyme | 3.5 |
| TRI | Copiloto tributario | 3.6 |
| SII | Conector SII | 3.7 |
| PAG | Pagos preparados y mandatos | 3.8 |
| AGE | Sistema multiagente | 3.9 |
| NEG | Negociación entre agentes | 3.10 |
| P2P | Pagos entre personas (alias, dividir gastos, cobro grupal) | 3.11 |
| FIA | Ventas por chat y libreta de fiado | 3.12 |
| EXP | Entender tu plata (explicador, deudas, ahorro, cartolas) | 3.13 |
| OFI | Finanzas abiertas | 3.14 |
| FRA | Antifraude | 3.15 |
| PRI | Privacidad y derechos del titular | 3.16 |

Categorías de RNF: `SEG` seguridad · `PRV` privacidad · `DIN` integridad del dinero · `AUD` auditoría · `IA` confiabilidad de la IA · `UX` usabilidad y accesibilidad · `MAR` identidad visual · `REN` rendimiento · `MAN` mantenibilidad · `OBS` observabilidad.

### 0.3 Prioridad (MoSCoW)

| Valor | Significado en la hackathon |
|---|---|
| **Must** | Sin esto no hay demo o se incumple una regla legal o de dinero |
| **Should** | Cubre un sub-ítem de la lámina del track; se hace en versión liviana si falta tiempo |
| **Could** | Suma al pitch; solo si sobra tiempo |
| **Won't** | Fuera del MVP, documentado para después (§10.2) |

### 0.4 Formato de historias y requerimientos

Historia de usuario:

> **HU-XXX-nn** · Como *\<perfil\>*, quiero *\<acción\>* para *\<beneficio\>*.
> Prioridad · Eje del track · Requerimientos que la cumplen

Requerimiento funcional:

| Campo | Contenido |
|---|---|
| ID y título | `RF-XXX-nn` · frase corta |
| Descripción | Qué debe hacer el sistema ("El sistema debe…") |
| Criterios de aceptación | Dado / Cuando / Entonces, verificables por un test o por la demo |
| Prioridad | MoSCoW |
| Trazabilidad | Historias, eje del track, fuente (documento y sección) |

### 0.5 Marcas de incertidumbre

| Marca | Uso |
|---|---|
| `[SUPUESTO]` | Decisión tomada sin fuente explícita; se valida con el equipo |
| `[POR VALIDAR]` | Dato con fuente secundaria o no verificada (p. ej. columnas del RCV) |
| `[AJUSTE]` | Diferencia deliberada respecto de una fuente, con su motivo |
| `TODO(legal)` | Duda legal real; no se interpreta, se consulta |

### 0.6 Diagramas

Todos los diagramas van en **Mermaid** dentro de este archivo (GitHub los dibuja y se versionan con el texto). Cada diagrama va en la sección que explica; el índice completo está en §10.4.

---

## 1. Introducción

### 1.1 Propósito

Este documento reúne **qué debe hacer kuadrAI y con qué restricciones**, en un formato verificable: cada requerimiento tiene un ID, criterios de aceptación y su trazabilidad hasta el eje del track, el test y la evidencia de la demo.

Lectores:

| Lector | Para qué lo usa |
|---|---|
| Equipo de desarrollo (carriles A–D) y sus agentes de código | Saber qué construir, con qué criterios de aceptación y en qué orden |
| Product Owner | Priorizar y verificar la cobertura de la lámina del track |
| Jurado de la hackathon | Ver el alcance, la cobertura de los ejes y cómo se aseguró la calidad |
| Quien se sume después | Entender el producto sin leer todo el historial |

### 1.2 Alcance del producto

**kuadrAI** es una aplicación web fintech chilena, mobile-first, para **pymes y freelancers que boletean honorarios**. Concilia la plata **desde el origen**: cada cobro nace con una referencia única, así que cuando llega el pago el sistema ya sabe de qué es.

```
Prefactura ──► Aprobación ──► Factura / Boleta ──► Cobro (link Payku) ──► Pago ──► Conciliado
```

**Dentro del alcance:**

- Plan de acción diario ("Hoy") con todo lo por cobrar, pagar, conciliar, confirmar y declarar.
- Cobros con links de **Payku** (PayIn) en vez de pedir datos bancarios.
- Ingesta de cartolas y conciliación explicable ("Modo cuadre").
- Servicios a honorarios de punta a punta: acuerdo, días u horas registrados, confirmación del cliente, boleta y pago.
- Copiloto tributario de quien boletea (retención, bolsa de impuestos, plazos).
- Conector SII con datos simulados o subidos por el usuario.
- Sistema multiagente con mandatos, negociación entre agentes y antifraude.
- Pagos entre personas, ventas por chat, fiado, ahorro y lectura de la propia plata.
- Privacidad visible ("Qué ve la IA") y derechos del titular.

**Fuera del alcance (límites que no se cruzan):**

- kuadrAI **no toca la plata**: no transfiere, no custodia fondos, no inicia pagos por cuenta de nadie, no usa payouts, wallet, escrow ni marketplace de Payku.
- **No emite** DTE ni boletas a nombre del usuario.
- **No pide ni guarda** la clave tributaria, el certificado digital ni claves bancarias, y no hace scraping de sii.cl ni de bancos.
- No es para consultoras de staffing ni empresas grandes (sin EST, organigramas ni aprobaciones multinivel).
- No entrega asesoría legal ni tributaria: los casos dudosos se derivan a un contador o abogado.

Lo pospuesto para después del MVP está en §10.2.

### 1.3 Definiciones y glosario

**Producto y dinero**

| Término | Definición |
|---|---|
| **Prefactura** | Borrador de cobro con referencia única, que el cliente aprueba antes de emitir la factura o boleta. Evita emitir (y pagar IVA) por algo que después se rechaza |
| **Referencia** | Código único de kuadrAI (máx. 40 caracteres) que viaja en el campo `order` de Payku y permite una conciliación casi segura |
| **Cobro** | Transacción PayIn de Payku creada por kuadrAI; su URL es el **link de cobro** (con QR) |
| **Pago preparado** | Cobro recibido que kuadrAI dejó verificado (días confirmados, documento que calza, riesgo OK, dentro del mandato) para que la persona lo pague. kuadrAI nunca lo ejecuta |
| **Mandato** | Autorización firmada por el usuario que define qué puede **preparar o aceptar** un agente: operación, contraparte, montos máximos, vigencia y propósito. El backend rechaza todo lo que esté fuera |
| **Umbral de aprobación** | Monto sobre el cual un pago preparado exige reautenticación o una segunda aprobación |
| **Conciliación** | Vincular un movimiento de la cartola con uno o más documentos (1:1, 1:N, N:1 o parcial), con una confianza y una justificación |
| **Confianza** | Probabilidad estimada de que un match sea correcto. ≥ 95 % concilia solo; 60–95 % pregunta y aprende; < 60 % va a revisión manual |
| **Regla aprendida** | Patrón que el usuario confirmó (p. ej. "M. GONZÁLEZ paga por Panadería Rosa") y que se aplica en los próximos matches |
| **Modo cuadre** | Pantalla de conciliación: cartola a la izquierda, documentos a la derecha, matches como líneas aqua |
| **Cartola** | Listado de movimientos de una cuenta bancaria, en CSV, Excel o PDF |
| **Alias kuadrAI** | Identificador (`@camila` o teléfono) que resuelve a un destino de pago verificado sin mostrar la cuenta |
| **Fiado** | Venta a crédito informal de un comercio de barrio; se registra en la libreta de fiado con su saldo y abonos |
| **Cuenta mula** | Cuenta usada para recibir dinero de fraudes; se detecta con un puntaje de señales explicable |
| **CLP entero** | Todos los montos son pesos chilenos enteros (`Clp`), nunca decimales |

**Tributario (Chile)**

| Término | Definición |
|---|---|
| **SII** | Servicio de Impuestos Internos |
| **DTE** | Documento Tributario Electrónico. Códigos usados: 33, 34, 39, 41, 52, 56, 61, 110, 111, 112 (ver `docs/tributario-cl.md`) |
| **BHE** | Boleta de Honorarios Electrónica; la emite el prestador con inicio de actividades |
| **BTE** | Boleta de Prestación de Servicios de Terceros; la emite **quien contrata** cuando el prestador no puede emitir BHE, y retiene |
| **Retención** | Porcentaje del bruto de una BHE que retiene el receptor obligado y paga al SII. 2026: 15,25 %; 2027: 16 %; 2028: 17 % (Ley 21.133) |
| **Bruto / líquido** | Bruto = monto de la boleta; líquido = bruto − retención |
| **PPM** | Pago Provisional Mensual; lo paga el emisor cuando su cliente no retiene |
| **Bolsa de impuestos** | Monto que kuadrAI aparta visualmente para el PPM o la renta de quien recibe pagos sin retención |
| **F29 / F22** | Declaración mensual de impuestos / declaración anual de renta (Operación Renta, abril) |
| **RCV** | Registro de Compras y Ventas que el usuario descarga desde sii.cl |
| **Mandatario Digital** | Mecanismo del SII para autorizar a un tercero; vía legítima de acceso fuera del MVP |
| **RUT** | Rol Único Tributario, validado con dígito verificador módulo 11 |

**Regulación y técnica**

| Término | Definición |
|---|---|
| **Ley Fintec** | Ley 21.521; regula, entre otros, la iniciación de pagos y el Sistema de Finanzas Abiertas |
| **PSIP** | Proveedor de Servicios de Iniciación de Pagos; exige registro en la CMF. kuadrAI no lo es |
| **SFA** | Sistema de Finanzas Abiertas (NCG 514 y 569 de la CMF); vigente desde julio de 2027 |
| **CMF** | Comisión para el Mercado Financiero |
| **Ley 21.719** | Nueva ley de protección de datos personales, vigente desde el 15-10-2027 (Ley 21.855). Hoy rige la Ley 19.628 |
| **Seudonimización** | Reemplazar RUT, nombres, correos, teléfonos y cuentas por marcadores (`[PERSONA_1]`) antes de enviar texto al LLM |
| **Guardián de privacidad** | Middleware obligatorio que seudonimiza hacia el LLM y reidentifica la respuesta |
| **Envelope encryption** | Cifrado de campo con una llave de datos protegida por una llave maestra en Cloud KMS (AES-256-GCM, AAD = uid + ruta) |
| **Blind index** | HMAC con pepper de un dato cifrado, para buscarlo sin descifrarlo (p. ej. por RUT) |
| **Prompt injection** | Texto en un documento o mensaje que intenta dar órdenes al agente. En kuadrAI, todo texto externo es dato, nunca instrucción |
| **Puerto / adaptador** | Interfaz del dominio (p. ej. `PaymentProvider`) y su implementación concreta (p. ej. `PaykuAdapter`, `MockPaymentAdapter`) |

### 1.4 Referencias

| Documento | Qué aporta |
|---|---|
| [`AGENTS.md`](../../AGENTS.md) | Contrato técnico: stack, reglas de dinero y datos, flujo Git, Definition of Done, tabla de ejes |
| [`docs/prompt-claude-code.md`](../prompt-claude-code.md) | Producto: módulos (§6), seguridad (§7), diseño (§8), plan por fases (§9) |
| [`docs/specs/mvp/design.md`](mvp/design.md) | Arquitectura: stack, arquetipo, estructura, cifrado, riesgos |
| [`README.md`](../../README.md) | Visión, núcleo del MVP, autonomía del agente, guion de la demo |
| [`docs/problematica.md`](../problematica.md) | Problema, perfiles, mapa del dolor, hipótesis |
| [`docs/marco-legal-chile.md`](../marco-legal-chile.md) | Ley 19.628/21.719, Ley Fintec, SII, secreto bancario |
| [`docs/payku.md`](../payku.md) | API de Payku: endpoints permitidos y prohibidos, estados, webhook |
| [`docs/tributario-cl.md`](../tributario-cl.md) | DTE, BHE/BTE, retenciones, plazos, feriados |
| [`docs/open-finance.md`](../open-finance.md) | SFA: consentimiento, vigencias, calendario |
| [`docs/design-system.md`](../design-system.md) · [`brand/`](../../brand/) | Sistema de diseño y marca |
| [`docs/prototipo/`](../prototipo/index.html) | Prototipo de baja fidelidad de las pantallas |
| [`docs/adr/`](../adr/) | Decisiones de arquitectura (0001 stack, 0006 Astryx, 0007 costo mínimo) |
| Skills `.claude/skills/` | `cumplimiento-cl`, `mover-plata-cl`, `payku-integracion`, `tributario-cl`, `marca-kuadrai` |

### 1.5 Jerarquía de fuentes y control de cambios

Cuando dos fuentes se contradicen, manda la de más arriba en su ámbito:

| Ámbito | Fuente que manda |
|---|---|
| Técnico | `AGENTS.md` + `docs/specs/mvp/design.md` |
| Producto | `docs/prompt-claude-code.md` |
| Legal | Skill `cumplimiento-cl` (y `docs/marco-legal-chile.md`) |
| Visual | Skill `marca-kuadrai` (y `brand/`) |

Este documento **no crea alcance nuevo**: ordena y hace verificable lo que dicen esas fuentes. Si un cambio de alcance se acuerda, se cambia primero en `AGENTS.md` y luego aquí, con una fila en §10.3.

Conflictos ya resueltos:

| Conflicto | Resolución | Dónde se decidió |
|---|---|---|
| El prompt (§0, punto 5) menciona "pagos desde la wallet de Payku" | **Manda la regla legal**: solo PayIn, sin wallet ni payouts. La pyme paga el link del freelancer | `AGENTS.md`, `PROGRESS.md` |
| `problematica.md` apunta a micro y pequeñas empresas; el prompt pone el foco en freelancers que boletean | Se cubren ambos; el **foco principal** es la relación freelancer ↔ pyme (§2.2) | `AGENTS.md` (Producto) |
| El documento de stack propone shadcn/ui | Se usa Astryx con tema de marca | ADR-0006 |

---

## 2. Descripción general

### 2.1 Problema y contexto

En Chile, millones de emprendedores, pymes y trabajadores independientes **venden bien, pero no saben con certeza quién les pagó, cuánto les deben ni cuánta plata tienen realmente**. La información vive repartida entre WhatsApp, la app del banco, el portal del SII y una planilla.

| Dato | Valor | Fuente |
|---|---|---|
| Mipymes | +1,2 millones, 98,5 % de las empresas, 48 % del empleo | Ministerio de Economía, 2026 |
| Pago fuera de plazo | 58 % de las facturas, 21,5 días de atraso promedio | Comportamiento de Pago entre Empresas en Chile 2026 |
| Cobro "a mano" | 74 % de las pymes cobra sin herramientas especializadas | Asech y CobranzaOnline |

**La raíz del problema**: en todo el ciclo de cobro **no hay un identificador común** que conecte el acuerdo, el documento tributario, el pago y el abono en el banco. Cada etapa vive en un sistema distinto y la persona hace de "pegamento" con su memoria.

Dolores concretos que kuadrAI ataca:

| Dolor | Cómo se ve hoy |
|---|---|
| "Pásame tus datos" | RUT, banco y cuenta por WhatsApp decenas de veces, con errores de tipeo |
| Pagos sin referencia | Llegan $18.000 de "M. GONZÁLEZ" y nadie sabe de qué son |
| Conciliación en planilla | Pagos agrupados, abonos parciales y retenciones que no calzan, resueltos el viernes en la tarde |
| Fraude | Comprobantes falsos idénticos a los del banco y proveedores que "cambian" su cuenta |
| Honorarios desordenados | Días trabajados sin evidencia acordada, boletas que no calzan, retenciones que nadie entiende |
| Miedo al SII | Cálculos de retención, PPM y plazos que generan angustia y multas |
| Llegar tarde | Los ERPs concilian a fin de mes y están pensados para el contador, no para el dueño |

**Propuesta de valor**: kuadrAI pone el identificador común desde el inicio y un agente de IA hace el trabajo de pegamento: concilia solo cuando está seguro, pregunta cuando duda y aprende de cada respuesta, sin tocar la plata y sin pedir claves.

El **criterio de evaluación** es la lámina del track *Fintech y Dinero* (sponsor: Payku), con seis ejes y 21 sub-ítems (tabla en `AGENTS.md`). Cada sub-ítem debe quedar cubierto por al menos un requerimiento (se verifica en §9.1).

**Diagrama de contexto del sistema**

```mermaid
flowchart LR
    FL(["Freelancer"])
    PY(["Pyme"])
    CT(["Contador<br/>solo lectura"])
    CL(["Cliente sin cuenta<br/>link firmado"])

    K["kuadrAI<br/>web mobile-first + agentes"]

    PK[["Payku<br/>PayIn y webhooks"]]
    SII[["SII<br/>mock o archivo RCV"]]
    LLM[["Proveedor LLM<br/>vía LlmPort"]]
    BAN[["Banco<br/>cartola subida por el usuario"]]
    OF[["Finanzas abiertas<br/>mock, listo para el SFA"]]

    FL -- "acuerdos, días, cobros" --> K
    PY -- "confirma, paga, concilia" --> K
    CT -- "revisa y exporta" --> K
    CL -- "confirma días o aprueba prefactura" --> K
    CL -- "paga el link" --> PK

    K -- "crea cobro y reconsulta estado" --> PK
    PK -. "webhook no confiable" .-> K
    K -- "lee documentos y obligaciones" --> SII
    K -- "solo texto seudonimizado" --> LLM
    BAN -. "archivo CSV, Excel o PDF" .-> K
    K -- "saldos y movimientos con consentimiento" --> OF
```

### 2.2 Perfiles de usuario y roles

Los perfiles son **ilustrativos** (personas compuestas), no personas reales. Se validan con 3 a 5 conversaciones durante la hackathon (hipótesis H1–H5 de `problematica.md`).

| ID | Perfil | Rol en el sistema | Necesidad principal |
|---|---|---|---|
| **P1** | **Camila Rojas**, 31, diseñadora freelance que boletea honorarios; también vende piezas por Instagram | `freelancer` | Cobrar sin "pásame tus datos", que le confirmen los días, saber cuánto le retienen y no temerle al SII |
| **P2** | **Rodrigo**, 45, dueño de una SpA de mantención con 6 trabajadores; contrata freelancers para turnos y proyectos | `pyme` | Saber quién le debe, conciliar pagos que no calzan, pagar a freelancers con evidencia y sin fraude |
| **P3** | **Paula**, 38, contadora independiente con 18 pymes | `contador` (invitado, solo lectura) | Recibir lo ya conciliado y solo las dudas, sin pedir claves a sus clientes |
| **P4** | **Cliente sin cuenta** (pyme o persona) | Sin cuenta; actúa por **link firmado de un solo uso** | Confirmar días, aprobar una prefactura o pagar un link con un clic |
| **P5** | **Comerciante de barrio** (almacén, pastelería) | `pyme` | Vender por chat, llevar el fiado y cobrar abonos sin planilla |

Notas:

- `[AJUSTE]` **P1** fusiona la "Camila que vende por Instagram" de `problematica.md` con la freelancer "Camila Rojas" del prompt (§6.0 y §6.3), porque el foco del producto pasó a quien boletea. Sus dolores de comprobantes falsos y pagos sin referencia se mantienen.
- `[AJUSTE]` **P2** agrega a Rodrigo el rol de contratar freelancers, que pide el prompt (§6.3, flujo pyme).
- `[SUPUESTO]` **P5** sale de los ejes "Ventas por chat" y "Fiado" (§6.6 del prompt); no está en `problematica.md`.
- Un mismo usuario puede tener los dos roles: un freelancer que cobra y a veces contrata a otro freelancer.
- Los agentes de IA actúan **en nombre** de P1, P2 y P5, siempre dentro de sus mandatos; no son usuarios del sistema.

**Roles y permisos de alto nivel** (detalle en §3 y §4.1):

| Capacidad | `freelancer` | `pyme` | `contador` | Cliente sin cuenta |
|---|---|---|---|---|
| Ver sus propios datos | ✓ | ✓ | Solo de quien lo invitó | Solo lo del link |
| Crear acuerdos, cobros y prefacturas | ✓ | ✓ | — | — |
| Confirmar días o aprobar prefacturas | — | ✓ | — | ✓ (link) |
| Firmar mandatos | ✓ | ✓ | — | — |
| Pagar en Payku | — (cobra) | ✓ | — | ✓ |
| Exportar para el contador | ✓ | ✓ | ✓ | — |

### 2.3 Entorno operativo

| Aspecto | Definición |
|---|---|
| Cliente | Web responsiva, **mobile-first** para el freelancer y el cliente sin cuenta; escritorio para "Hoy" y "Modo cuadre" |
| Navegadores | Últimas dos versiones de Chrome, Safari (iOS) y Firefox `[SUPUESTO]` |
| Idioma y formato | Español de Chile; montos `$1.234.567`; fechas `dd/mm/aaaa`; zona horaria America/Santiago |
| Temas | Claro y oscuro desde el día uno (`prefers-color-scheme`) |
| Hosting | Firebase App Hosting (Cloud Run), Node 22, región `us-central1` (ADR-0007) |
| Backend | Next.js 16.5 (App Router, Route Handlers, Server Actions) + Cloud Functions 2nd gen |
| Datos | Firestore + Security Rules, Cloud Storage, Secret Manager, Cloud KMS |
| IA | Genkit detrás de `LlmPort` (proveedor intercambiable) |
| Desarrollo y demo | Firebase Emulator Suite con el proyecto `demo-kuadrai` y datos del seed |

### 2.4 Restricciones

**Legales y de negocio (no negociables)**

| # | Restricción | Fuente |
|---|---|---|
| R1 | kuadrAI no ejecuta transferencias, no custodia fondos ni inicia pagos por terceros (no es PSIP) | Ley 21.521; `AGENTS.md` regla de dinero 1 |
| R2 | Solo PayIn de Payku; endpoints de wallet, payout, escrow, marketplace, suscripción y anulación prohibidos | `docs/payku.md` §7 |
| R3 | Nunca pedir, guardar ni usar clave tributaria, certificado digital ni claves bancarias; sin scraping | `cumplimiento-cl` |
| R4 | Diseñar como si rigiera la Ley 21.719 | `AGENTS.md`, §7 del prompt |
| R5 | No apuntar a producción del SII (`palena.sii.cl`), bancos, correos o WhatsApp reales, ni a Payku producción, sin aprobación del líder | `AGENTS.md` (autonomía) |
| R6 | Datos de demo 100 % sintéticos (RUT válidos pero ficticios) | `AGENTS.md` |
| R7 | No entregar asesoría legal ni tributaria; derivar los casos dudosos | Prompt §6.3, §6.4 |

**De proyecto**

| # | Restricción | Fuente |
|---|---|---|
| R8 | Demo funcional en menos de 24 h, con 4 personas | Prompt §0, README |
| R9 | Costo mínimo: Blaze con la prueba gratuita de GCP, alertas de presupuesto, instancias en cero | ADR-0007 |
| R10 | Stack fijo: Next.js 16.5 + Firebase + Astryx; TypeScript strict; dependencias justificadas en el commit | ADR-0001, ADR-0006, `AGENTS.md` |
| R11 | Una sola rama (`main`), `pnpm verify` verde antes de cada push, sin `--force` | `AGENTS.md` |
| R12 | `packages/agents` y `packages/shared` no importan Next ni Firebase | `AGENTS.md` (regla de dependencias) |

### 2.5 Supuestos y dependencias

| # | Supuesto o dependencia | Si no se cumple |
|---|---|---|
| S1 | El ambiente de desarrollo de Payku (`des.payku.cl`) está disponible y el equipo tiene tokens de prueba | Se usa `MockPaymentAdapter` en la demo |
| S2 | El webhook de Payku llega a un endpoint público (túnel en local) | Se reconsulta el estado por polling desde la UI |
| S3 | El SII se simula con `MockSiiAdapter`; el RCV real se puede subir como archivo | Solo mock |
| S4 | `[POR VALIDAR]` Columnas del CSV del RCV y de los listados de BHE | No se escribe el parser hasta tener un archivo real anonimizado |
| S5 | `[POR VALIDAR]` Feriados 2026–2027 desde fuente secundaria | Confirmar con BCN; la tabla es configurable |
| S6 | El SFA no está operativo hasta julio de 2027 | Se presenta como "listo para el SFA", con mock y subida manual de cartolas |
| S7 | Next.js 16.5 funciona en App Hosting aunque aún no figure como versión activa | Fijar la última versión soportada o desplegar el contenedor en Cloud Run |
| S8 | El proyecto Firebase en plan Blaze lo habilita el líder | Demo sobre emuladores en local |
| S9 | Hay un proveedor de LLM con cuota disponible | Respuestas del agente con plantillas deterministas para la demo `[SUPUESTO]` |

### 2.6 Alcance del MVP: real vs. simulado

| Capacidad | En el MVP | Notas |
|---|---|---|
| Prefactura, link de aprobación y link de cobro | **Real** | Payku en ambiente de desarrollo |
| Webhook de Payku con reconsulta de estado | **Real** | Idempotente y auditado |
| Ingesta de cartola con IA | **Real** | CSV, Excel o PDF subido por el usuario |
| Motor de conciliación y agente con herramientas | **Real** | Con umbrales de confianza y reglas aprendidas |
| Verificador de comprobantes (OCR) | **Real** | Cruce con la cartola o con el estado en Payku |
| Servicios a honorarios y confirmación del cliente | **Real** | Link firmado de un solo uso |
| Cálculos tributarios (retención, bolsa, plazos) | **Real** | Tablas de configuración con fuente |
| Mandatos, negociación y antifraude | **Real** | Validados en el backend |
| Cifrado de campo y "Qué ve la IA" | **Real** | KEK de prueba en local y CI |
| Documentos y obligaciones del SII | **Simulado** | `MockSiiAdapter` (seed); `RcvArchivoAdapter` si hay archivo |
| Emisión de DTE y BHE | **Simulado** | Guía con datos prellenados y link a sii.cl; el usuario emite |
| Canal WhatsApp | **Simulado** | Chat web con look de WhatsApp |
| Llegada de transferencias bancarias | **Simulado** | Botón que inyecta movimientos |
| Finanzas abiertas | **Simulado** | `MockOpenFinanceAdapter` con consentimiento real modelado |
| Envío de correos y recordatorios | **Simulado** | Se redactan y se aprueban; no salen a destinatarios reales |

### 2.7 Épicas y mapa de historias

**Épicas**

| ID | Épica | Módulos | Perfiles | Ejes del track que cubre |
|---|---|---|---|---|
| E-01 | Saber qué hacer hoy | HOY | P1, P2 | Pymes: Cobranza |
| E-02 | Cobrar sin "pásame tus datos" | COB | P1, P2, P4 | Pymes: Cobranza · Infra: APIs de cobro y pago |
| E-03 | Cuadrar la plata | CAR, CON | P2, P3 | Infra: Conciliación · Entender: Lectura de cartolas |
| E-04 | Honorarios de punta a punta | HON | P1, P2, P4 | Pymes: Facturas |
| E-05 | Perderle el miedo al SII | TRI, SII | P1, P2, P3 | Pymes: Facturas · Entender: Deudas, Ahorro |
| E-06 | Pagar seguro, con mandato | PAG | P2 | Agentes: Pagan y cobran · Infra: APIs de cobro y pago |
| E-07 | Agentes que trabajan por mí | AGE, NEG | P1, P2 | Agentes: Pagan y cobran, Negocian precios, Se pagan entre ellos |
| E-08 | Pagar y cobrar entre personas | P2P | P1, P4 | Pagos entre personas: Dividir gastos, Cobros grupales, Alias |
| E-09 | Vender por chat y llevar el fiado | FIA | P5 | Pymes: Ventas por chat, Fiado |
| E-10 | Entender mi plata | EXP, OFI | P1, P2, P5 | Entender: Gastos, Deudas, Ahorro · Infra: Finanzas abiertas |
| E-11 | Que no me estafen | FRA | P1, P2, P5 | Fraude: Suplantación, Cuentas mula, WhatsApp, Prompt injection |
| E-12 | Controlar mis datos | PRI | Todos | Transversal (requisito de evaluación §7 del prompt) |

Las 12 épicas cubren los 21 sub-ítems de la lámina. Las historias de cada épica se escriben en su módulo de la sección 3.

**Mapa de historias**

La columna vertebral es el recorrido de la plata, de izquierda a derecha (1 a 6). Debajo de cada actividad están las épicas que la resuelven y el perfil que más la usa. La prioridad de cada historia se fija en las fases 2 a 4.

```mermaid
flowchart TB
    subgraph A6["6 · Entender"]
        direction LR
        f1["E-01 Hoy: qué hacer ahora<br/>P1 · P2"]
        f2["E-10 Gastos, deudas y ahorro<br/>P1 · P5"]
        f3["E-12 Qué ve la IA y mis datos<br/>todos"]
    end
    subgraph A5["5 · Declarar"]
        direction LR
        e1["E-05 Retención, bolsa y plazos<br/>P1"]
        e2["E-05 Documentos y deudas SII<br/>P2 · P3"]
    end
    subgraph A4["4 · Cuadrar"]
        direction LR
        d1["E-03 Cartola y Modo cuadre<br/>P2 · P3"]
        d2["E-11 Verificar comprobante<br/>P1"]
    end
    subgraph A3["3 · Pagar"]
        direction LR
        c1["E-04 Cliente confirma días<br/>P4"]
        c2["E-06 Pago preparado con mandato<br/>P2"]
        c3["E-11 Alertas de fraude<br/>P1 · P2"]
    end
    subgraph A2["2 · Cobrar"]
        direction LR
        b1["E-02 Prefactura y link de Payku<br/>P1 · P2"]
        b2["E-08 Alias y dividir gastos<br/>P1 · P4"]
        b3["E-09 Abono de fiado<br/>P5"]
    end
    subgraph A1["1 · Acordar"]
        direction LR
        a1["E-04 Acuerdo y registro de días<br/>P1 · P2"]
        a2["E-07 Negociación entre agentes<br/>P1 · P2"]
        a3["E-09 Venta por chat<br/>P5"]
    end
```

**Recorridos por perfil** (resumen; cada paso se vuelve historia en §3):

| Perfil | Recorrido principal en la demo |
|---|---|
| P1 Camila | Crea un acuerdo por chat → registra sus días desde el celular → el cliente los confirma → kuadrAI calcula bruto, retención y líquido → emite la BHE en sii.cl con datos prellenados → comparte el link de Payku → el pago llega conciliado y la bolsa de impuestos se actualiza |
| P2 Rodrigo | Abre "Hoy" → confirma los días de un freelancer → kuadrAI cruza la BHE con lo confirmado → paga el pago preparado en Payku dentro del mandato → concilia la cartola en Modo cuadre → recibe la alerta de una cuenta cambiada |
| P3 Paula | Recibe la invitación → ve lo conciliado y solo las dudas → exporta el resumen para el F29 |
| P4 Cliente | Abre el link firmado → confirma los días u objeta → paga en Payku, sin crear cuenta |
| P5 Comerciante | Escribe "véndele 3 tortas a la Sra. Ana" → comparte el link → anota un fiado → aprueba un recordatorio amable |

---

## 3. Requerimientos funcionales

> ⏳ **Pendiente.** Fase 2: 3.1–3.4 · Fase 3: 3.5–3.7 · Fase 4: 3.8–3.16. Cada módulo parte con sus historias (`HU-`) y sigue con sus requerimientos (`RF-`).

### 3.1 Plan de acción "Hoy" (HOY) ⏳
### 3.2 Prefacturas y cobros (COB) ⏳
### 3.3 Ingesta de cartolas (CAR) ⏳
### 3.4 Conciliación — "Modo cuadre" (CON) ⏳
### 3.5 Servicios a honorarios (HON) ⏳
### 3.6 Copiloto tributario (TRI) ⏳
### 3.7 Conector SII (SII) ⏳
### 3.8 Pagos preparados y mandatos (PAG) ⏳
### 3.9 Sistema multiagente (AGE) ⏳
### 3.10 Negociación entre agentes (NEG) ⏳
### 3.11 Pagos entre personas (P2P) ⏳
### 3.12 Ventas por chat y fiado (FIA) ⏳
### 3.13 Entender tu plata (EXP) ⏳
### 3.14 Finanzas abiertas (OFI) ⏳
### 3.15 Antifraude (FRA) ⏳
### 3.16 Privacidad y derechos del titular (PRI) ⏳

---

## 4. Requerimientos no funcionales

> ⏳ **Pendiente (fase 5).**

### 4.1 Seguridad (SEG) ⏳
### 4.2 Privacidad y protección de datos (PRV) ⏳
### 4.3 Integridad del dinero (DIN) ⏳
### 4.4 Auditoría y trazabilidad (AUD) ⏳
### 4.5 Confiabilidad de la IA (IA) ⏳
### 4.6 Usabilidad y accesibilidad (UX) ⏳
### 4.7 Identidad visual (MAR) ⏳
### 4.8 Rendimiento (REN) ⏳
### 4.9 Mantenibilidad y calidad de código (MAN) ⏳
### 4.10 Observabilidad (OBS) ⏳

---

## 5. Requerimientos de arquitectura (SOLID)

> ⏳ **Pendiente (fase 5).**

### 5.1 S — Responsabilidad única ⏳
### 5.2 O — Abierto/cerrado ⏳
### 5.3 L — Sustitución de Liskov ⏳
### 5.4 I — Segregación de interfaces ⏳
### 5.5 D — Inversión de dependencias ⏳
### 5.6 Vista de capas, puertos y componentes ⏳
### 5.7 Decisiones de arquitectura (ADR) ⏳

---

## 6. Requerimientos de datos

> ⏳ **Pendiente (fase 6).**

### 6.1 Modelo de dominio ⏳
### 6.2 Máquinas de estado ⏳
### 6.3 Clasificación de datos ⏳
### 6.4 Retención y borrado ⏳
### 6.5 Datos de demo (seed) ⏳

---

## 7. Interfaces externas

> ⏳ **Pendiente (fase 6).**

### 7.1 Interfaz de usuario ⏳
### 7.2 Payku ⏳
### 7.3 SII ⏳
### 7.4 Proveedor de LLM ⏳
### 7.5 Interfaces entre agentes ⏳

---

## 8. Requerimientos legales y regulatorios

> ⏳ **Pendiente (fase 7).**

### 8.1 kuadrAI no toca la plata (Ley Fintec) ⏳
### 8.2 Protección de datos personales ⏳
### 8.3 Tributario ⏳
### 8.4 Avisos obligatorios en la UI ⏳

---

## 9. Verificación y aceptación

> ⏳ **Pendiente (fase 7).**

### 9.1 Matriz de trazabilidad ⏳
### 9.2 Estrategia de pruebas ⏳
### 9.3 Casos de abuso ⏳
### 9.4 Definition of Done ⏳
### 9.5 Guion de la demo como prueba de aceptación ⏳

---

## 10. Anexos

> ⏳ **Pendiente (fase 7).**

### 10.1 Riesgos abiertos y supuestos por validar ⏳
### 10.2 Fuera del alcance del MVP ⏳
### 10.3 Historial de cambios

| Versión | Fecha | Cambio |
|---|---|---|
| 0.1 | 2026-12-05 | Esqueleto, convenciones (§0), introducción (§1) y descripción general (§2) |

### 10.4 Índice de diagramas

| Diagrama | Sección | Estado |
|---|---|---|
| Contexto del sistema | 2.1 | ✓ |
| Mapa de historias | 2.7 | ✓ |
| Casos de uso por perfil | 3 | ⏳ fase 2 |
| Flujo de conciliación con umbrales | 3.4 | ⏳ fase 2 |
| Flujo de honorarios de punta a punta | 3.5 | ⏳ fase 3 |
| Flujo del pago preparado | 3.8 | ⏳ fase 4 |
| Orquestador, agentes y herramientas | 3.9 | ⏳ fase 4 |
| Bloqueo antifraude y prompt injection | 3.15 | ⏳ fase 4 |
| Capas, puertos y adaptadores | 5.6 | ⏳ fase 5 |
| Componentes C4 | 5.6 | ⏳ fase 5 |
| Modelo de dominio (entidad-relación) | 6.1 | ⏳ fase 6 |
| Máquinas de estado (prefactura, cobro, confirmación, mandato) | 6.2 | ⏳ fase 6 |
| Secuencia: webhook de Payku | 7.2 | ⏳ fase 6 |
| Secuencia: guardián de privacidad y LLM | 7.4 | ⏳ fase 6 |
| Secuencia: negociación entre agentes | 7.5 | ⏳ fase 6 |
