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

### Visión del MVP

> Esta es la visión con que partió el proyecto. Lo que ya está construido, y lo que todavía no, está en [Estado actual](#estado-actual).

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

## Estado actual

Al 6 de diciembre de 2026 (tarea T-60). El detalle, tarea por tarea, está en [`PROGRESS.md`](PROGRESS.md).

### Módulos construidos

| Módulo | Ruta | Qué hace hoy |
| --- | --- | --- |
| Inicio | `/dashboard` | Métricas del día: cobros, alertas por revisar, pagos preparados y fiado |
| Cobros | `/cobros` | Link de cobro de Payku (sandbox), webhook firmado por cobro con reconsulta, reembolsos solo propuestos y datos del comprobante de pago |
| Ventas por chat | `/ventas` | Un mensaje se convierte en venta con link de cobro (parser determinista, sin LLM) |
| Fiado | `/fiado` | Libreta de fiado con abonos por link de Payku |
| Conciliación | `/conciliacion` | Motor determinista y explicable; concilia solo si el cobro está pagado, tiene referencia, el monto calza y es ≤ $300.000 |
| Documentos SII | `/documentos`, `/boletas/nueva` | Conector SII de prueba, importación del RCV, boletas de honorarios y razón social por RUT |
| Honorarios | `/honorarios` | Acuerdos, registro de días y confirmación del cliente por link de un solo uso (`/confirmar/[token]`) |
| Copiloto tributario | `/copiloto` | Calculadora bruto ↔ líquido, quién retiene, bolsa de impuestos y calendario PPM / F29 / Renta |
| Pagos y mandatos | `/pagos`, `/mandatos` | kuadrAI prepara el pago y la persona lo hace; mandatos firmados (JWS) con topes |
| Wallet (PayOut) | `/cuenta-cobro` | Cuenta de cobro cifrada y PayOut **solo en sandbox**, con firma humana y reautenticación ([ADR-0008](docs/adr/0008-payout-sandbox.md)) |
| Alertas de fraude | `/alertas` | Compras sospechosas con retención interna, pago doble y mensajes de WhatsApp sospechosos |
| Finanzas abiertas | `/finanzas-abiertas`, `/mis-cuentas` | Consentimiento modelado según el SFA, con datos de demostración |
| Entender tu plata | — | Gastos por categoría, cartola explicada y deudas: lógica y contrato listos (T-47); la pantalla está en curso |
| WhatsApp | `/api/whatsapp/webhook` | Solo con mock: vinculación por código, venta por chat y simulador en modo demo |
| Registro de perfil | — | Del lado del servidor, **cerrado por defecto** hasta tener verificación de RUT (T-55) |
| Landing pública | `/` | Concepto «la mesa de cuadre», con logo animado |

### Todavía no construido

- **Agente con modelo de lenguaje**: existe el puerto `LlmPort` en `packages/agents`, pero ningún flujo llama a un LLM. El orquestador en Cloud Functions tampoco existe (`functions/` está vacío).
- **Verificador de comprobantes con OCR** e **ingesta de cartolas con IA**.
- Vista **"Modo cuadre"** de la conciliación.
- Pagos entre personas (dividir gastos, cobros grupales, alias), negociación de precios y prueba de *prompt injection*.
- **App Check** y el primer deploy en la nube (ver [Deploy](#deploy)).

### Real vs. simulado

| Real (en sandbox o emuladores) | Simulado |
| --- | --- |
| Cobros con Payku sandbox y su webhook | SII: conector de prueba, sin clave tributaria ni scraping |
| Conciliación, mandatos y pagos preparados | Finanzas abiertas: cartola de demostración |
| PayOut de la wallet en el sandbox de Payku | WhatsApp: mock firmado como Meta, sin canal real |
| Cifrado de campos, índice ciego y auditoría encadenada | "Simular pago" de cobros en modo demo (`KUADRAI_DEMO=1`) |

## Demo

El recorrido que cubre el smoke E2E ([`docs/e2e.md`](docs/e2e.md)), con el seed de demostración:

1. Iniciar sesión como Camila (pastelería) y ver **Inicio**.
2. Crear un cobro y abrir el link de Payku sandbox, o usar **"Simular pago"** en modo demo.
3. Ver el cobro **conciliado** en `/conciliacion`, con su justificación.
4. Revisar una **alerta de fraude**: compra sospechosa con el mandato suspendido hasta que la persona confirme "Fui yo".
5. Calcular una boleta de honorarios en el **copiloto tributario**.

## Arquitectura

Monorepo pnpm en TypeScript estricto sobre **Next.js 16.5 + Firebase** ([ADR-0001](docs/adr/0001-stack.md)). Es un monolito modular organizado en puertos y adaptadores. La web se sirve desde **Render** y Firebase queda solo para Authentication y Firestore ([ADR-0010](docs/adr/0010-render-firebase.md)).

```mermaid
flowchart LR
  U["Navegador"]

  subgraph R["Render"]
    WEB["Next.js: UI, Server Actions<br/>y Route Handlers"]
  end

  subgraph FB["Firebase"]
    AUTH["Firebase Auth"]
    DB[("Cloud Firestore<br/>+ Security Rules")]
  end

  PAY["Payku sandbox<br/>PayIn y PayOut de la wallet"]

  U -->|inicia sesión| AUTH
  U -->|"HTTPS + cookie de sesión"| WEB
  U -.->|"solo lectura de lo propio"| DB
  WEB -->|verifica sesión| AUTH
  WEB -->|"Admin SDK: toda escritura"| DB
  WEB -->|"crea y consulta cobros y payouts"| PAY
  PAY -->|"webhook (siempre se reconsulta)"| WEB
```

- **Admin SDK**: usa una cuenta de servicio dedicada (`kuadrai-render`) con roles mínimos: Firebase Authentication Admin y Cloud Datastore User.
- **Secretos** (KEK, peppers y tokens de Payku sandbox): variables secretas de Render. La KEK la lee `EnvKeyWrapper` (`packages/crypto`). Cloud KMS queda para cuando haya datos reales ([ADR-0009](docs/adr/0009-kek-secret-manager.md)).
- **Agentes y LLM**: la arquitectura objetivo (orquestador en Cloud Functions y Gemini vía Genkit detrás de `LlmPort`) está en el [diseño](docs/specs/mvp/design.md), pero todavía no se construye.
- **Storage y Functions** no se usan hoy. Sus reglas existen y están probadas, *deny-by-default*.

### Paquetes

| Ruta | Contenido |
| --- | --- |
| `apps/web` | App Next.js con el sistema de diseño Astryx ([ADR-0006](docs/adr/0006-astryx.md)) |
| `packages/agents` | Registro de herramientas, mandatos y puertos de agentes (sin dependencias de Next ni Firebase) |
| `packages/shared` | Esquemas Zod, tipos, puertos y reglas de dominio |
| `packages/crypto` | Cifrado de campos (AES-256-GCM), índice ciego, auditoría encadenada y `EnvKeyWrapper` |
| `packages/integrations` | Adaptadores de Payku (PayIn y PayOut sandbox), SII, finanzas abiertas y WhatsApp, cada uno con su mock |
| `packages/seed` | Datos de demo 100 % sintéticos, para emuladores y para el proyecto real (`seed:remoto`) |
| `functions` | Reservado para Cloud Functions; vacío por ahora |
| `tests/rules` | Tests de Security Rules en el emulador |
| `tests/e2e` | Smoke E2E con Playwright |

### Datos

Las colecciones de Firestore se definen en [`packages/shared/src/schemas/collections.ts`](packages/shared/src/schemas/collections.ts): usuarios y auditoría, contrapartes y documentos del SII, servicios a honorarios, cobros y mandatos, y conciliación. El navegador no escribe en las colecciones de dominio; esas escrituras pasan por el servidor.

El desarrollo y los tests corren en Firebase Emulator Suite (proyecto `demo-kuadrai`), sin credenciales ni costo ([ADR-0007](docs/adr/0007-costo-minimo.md)).

## Cumplimiento legal y seguridad

kuadrai maneja datos financieros de personas reales, así que el diseño parte de la normativa chilena:

- **No tocamos la plata:** mostramos datos de pago, preparamos pagos y conciliamos, pero la persona paga. No custodiamos fondos. La única excepción es el PayOut de la wallet de la propia pyme, solo en el sandbox de Payku, con firma humana y reautenticación ([ADR-0008](docs/adr/0008-payout-sandbox.md)).
- **Nunca credenciales:** no pedimos claves del banco ni la Clave Tributaria del SII. En el MVP los datos del SII y de finanzas abiertas son de demostración.
- **Minimización hacia el LLM:** RUT, nombres y cuentas se seudonimizan antes de enviarse al modelo.
- **Humano en el circuito:** el agente propone y el usuario confirma toda acción con efectos.
- **Datos de prueba 100 % sintéticos.**

📄 Investigación completa (Ley 21.719, Ley Fintec 21.521, SII, secreto bancario, delitos informáticos): [`docs/marco-legal-chile.md`](docs/marco-legal-chile.md)
🤖 Skill para Claude Code con las reglas operativas: [`.claude/skills/cumplimiento-cl/SKILL.md`](.claude/skills/cumplimiento-cl/SKILL.md)

## Marca

Logo, paleta Gruvbox · Aqua y tokens CSS en [`brand/`](brand/) (guía en [`brand/README.md`](brand/README.md)).
🤖 Skill para Claude Code: [`.claude/skills/marca-kuadrai/SKILL.md`](.claude/skills/marca-kuadrai/SKILL.md)

## Estructura del repo

```
apps/web/
  src/app/(app)/      páginas con sesión (Inicio, cobros, conciliación, honorarios…)
  src/app/(public)/   login, /pago/*, /confirmar/[token] y /estilo
  src/app/api/        route handlers: sesión, salud y webhooks de Payku y WhatsApp
  src/lib/data/       lógica de negocio por módulo (acciones, esquemas y repositorios)
packages/             agents · shared · crypto · integrations · seed
tests/                rules (Security Rules) · e2e (Playwright)
harness/              verify.sh, hooks de los agentes de código, evals y fixtures
docs/                 ADR, specs, guías de deploy y contratos para el frontend
brand/                logos, tokens CSS y animaciones
deploy/render/        plantilla de variables y script de secretos
```

El trabajo se reparte en dos carriles sobre `main`: **D** (frontend) y **B** (lógica de negocio). B publica primero el contrato de cada módulo (`lib/data/<módulo>/tipos.ts` o `esquemas.ts`) y D construye contra él. Las reglas completas del equipo, incluidas las reglas de dinero y datos, están en [`AGENTS.md`](AGENTS.md).

## Cómo correrlo

Requisitos: Node 22, pnpm y Java 21 (para los emuladores de Firestore).

```bash
pnpm install
pnpm emulators                       # terminal 1: Auth, Firestore y Storage en local
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  GCLOUD_PROJECT=demo-kuadrai pnpm --filter @kuadrai/seed seed
pnpm dev                             # terminal 2: http://localhost:3000
```

Usuario de demo: `camila@demo.kuadrai.test`. Su clave es la del emulador que define el seed.

| Comando | Qué hace |
| --- | --- |
| `pnpm verify` | Typecheck, lint, tests unitarios y tests de reglas (estos últimos se omiten si no hay Java) |
| `pnpm test` | Solo los tests unitarios (Vitest) |
| `pnpm test:rules` | Tests de Security Rules en el emulador |
| `pnpm e2e` | Smoke E2E con Playwright contra un server ya levantado ([`docs/e2e.md`](docs/e2e.md)) |
| `pnpm build` / `pnpm start` | Build y arranque de producción de `apps/web` |

## Deploy

La web va a **Render** y Firebase queda para Auth y Firestore ([ADR-0010](docs/adr/0010-render-firebase.md); paso a paso en [`docs/deploy-render.md`](docs/deploy-render.md)). El código y las plantillas están listos (`render.yaml`, `deploy/render/`). **Todavía no hay deploy**: faltan las credenciales y la aprobación del líder. Cada deploy es manual.

Firebase App Hosting ([`docs/deploy.md`](docs/deploy.md)) queda documentado como plan B. Ninguna de las dos opciones es apta para datos reales: la demo usa solo datos sintéticos y Payku en sandbox.

## Documentación

| Tema | Documentos |
| --- | --- |
| Problema y requisitos | [`problematica.md`](docs/problematica.md), [`specs/requerimientos.md`](docs/specs/requerimientos.md), [`specs/mvp/design.md`](docs/specs/mvp/design.md) |
| Decisiones (ADR) | [`docs/adr/`](docs/adr/) |
| Payku | [`payku.md`](docs/payku.md), [`payku-urls.md`](docs/payku-urls.md), [`payku-wallet.md`](docs/payku-wallet.md), [`payku-payout-cl.md`](docs/payku-payout-cl.md) |
| Dominio chileno | [`tributario-cl.md`](docs/tributario-cl.md), [`open-finance.md`](docs/open-finance.md), [`marco-legal-chile.md`](docs/marco-legal-chile.md) |
| Contratos para el frontend | [`wallet-frontend.md`](docs/wallet-frontend.md), [`whatsapp-frontend.md`](docs/whatsapp-frontend.md), [`entender-frontend.md`](docs/entender-frontend.md), [`registro-frontend.md`](docs/registro-frontend.md), [`comprobante-frontend.md`](docs/comprobante-frontend.md) |
| Diseño | [`design-system.md`](docs/design-system.md), [`docs/prototipo/`](docs/prototipo/) |
| Deploy y pruebas | [`deploy-render.md`](docs/deploy-render.md), [`deploy.md`](docs/deploy.md), [`e2e.md`](docs/e2e.md) |

## Equipo

4 personas · 24 horas · demo funcional.

| Integrante           | Rol             |
| -------------------- | --------------- |
| _Camilo Masfeld_     | Tech Lead       |
| _Maximiliano Garcia_ | FullStack Dev   |
| _Ricardo Contreras_  | Prompt Engineer |
| _Diego Vilches_      | Product Owner   |
