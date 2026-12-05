# Ecosistema multi-agéntico MVP 24 h — Next.js + Firebase

Dec 5, 2026 · @Maximiliano García

## Decisión de stack

Ninguno de los cuatro stacks clásicos encaja: el MVP usa **Next.js 16 + Firebase**, un stack TypeScript full-stack y serverless que elimina servidores que administrar durante las 24 horas. Equivale a un "MERN serverless": React en el front, Node en el servidor, y Firestore como base documental en lugar de MongoDB.

| Stack | Encaje para un MVP multi-agéntico de 24 h | Motivo |
| --- | --- | --- |
| LAMP | Bajo | Servidor Linux/Apache que operar y parchear; PHP sin ecosistema fuerte de agentes LLM |
| XAMPP | Nulo en producción | Pensado para desarrollo local; no es un entorno de despliegue seguro |
| MEAN | Medio | JS full-stack, pero Angular y Express exigen más código base y servidor propio |
| MERN | Medio-alto | Muy cercano, pero hay que operar Express y MongoDB y armar auth a mano |
| **Next.js + Firebase** | **Alto** | Front y backend en un repo, auth, base en tiempo real, hosting y secretos gestionados |

### Stack final

| Capa | Tecnología | Rol en el MVP |
| --- | --- | --- |
| Web + BFF | Next.js 16 (App Router, Server Actions, Route Handlers), TypeScript strict | UI, endpoints y validación del lado servidor |
| UI | Tailwind CSS + shadcn/ui | Componentes rápidos y accesibles |
| Hosting | Firebase App Hosting (Cloud Run), Node.js 22 | Build y deploy automático desde GitHub |
| Identidad | Firebase Authentication + session cookies HttpOnly | Login Google/email; roles vía custom claims |
| Datos | Cloud Firestore + Security Rules | Runs, pasos de agentes, memoria; tiempo real con onSnapshot |
| Archivos | Cloud Storage for Firebase | Adjuntos y artefactos generados por agentes |
| Ejecución asíncrona | Cloud Functions 2nd gen (triggers de Firestore) | Ejecuta corridas largas fuera del request HTTP |
| Orquestación IA | Genkit (TypeScript) + adaptador de modelo | Flows, tools tipadas, trazas; Gemini por defecto, intercambiable |
| Secretos | Cloud Secret Manager | Claves de LLM y llaves de firma, nunca en el repo |
| Cifrado | Cloud KMS | Llave maestra para cifrado por sobre (envelope) |
| Anti-abuso | Firebase App Check (reCAPTCHA Enterprise) | Solo tu app puede llamar a Firestore, Storage y Functions |
| Calidad | Zod, Vitest, Playwright, Firebase Emulator Suite | Contratos, tests unitarios, E2E y de reglas |

Versión de referencia: Next.js 16.5 salió el 2 de diciembre de 2026 ([blog de Next.js](https://nextjs.org/blog/next-16-5)). La tabla de soporte de App Hosting aún lista hasta Next.js 15.2.x como activa y exige Node.js 22 o superior ([docs de App Hosting](https://firebase.google.com/docs/app-hosting/frameworks-tooling)); se valida en la hora 0 (ver Riesgos).

## Arquetipo

El arquetipo es un **monolito modular con patrón orquestador–trabajadores**, guiado por eventos de Firestore y organizado en puertos y adaptadores. Es un solo repo y un solo deploy web, pero los agentes corren fuera del request HTTP y nunca reciben llamadas directas del navegador.

&#91;embedded content: arquitectura del MVP · web, datos y agentes\]

Flujo de una corrida:

1. El usuario envía un objetivo; la Server Action valida sesión e input y crea `runs/{runId}` en estado `queued`.
2. El trigger `onRunCreated` despierta al Orquestador, que planifica y delega en Researcher, Executor y Reviewer.
3. Cada paso se escribe en `runs/{runId}/steps`; el navegador los ve llegar en tiempo real con `onSnapshot`.
4. Si una tool tiene efectos, la corrida pasa a `needs_approval` y espera al usuario.
5. El Reviewer aprueba o devuelve; la corrida termina en `done` o `failed` con su motivo.

Por qué este arquetipo y no microservicios: en 24 horas un solo despliegue reduce la superficie de ataque y el costo operativo, y los puertos permiten separar un agente en su propio servicio más adelante sin reescribirlo.

## Estructura de directorios

Monorepo pnpm con tres zonas: la app web, el núcleo de agentes como paquete independiente del framework, y el harness (docs, evals, scripts) como ciudadano de primera clase.

```text
agentic-mvp/
├─ AGENTS.md                  # contrato para agentes de código: comandos, reglas, prohibiciones
├─ CLAUDE.md                  # una línea: "Lee y sigue AGENTS.md"
├─ .claude/
│  ├─ settings.json            # hooks: lint/typecheck tras cada edición, bloqueo de .env
│  └─ commands/                # /verify, /new-agent, /new-adr
├─ .kiro/steering/             # mismo contrato para Kiro (product.md, tech.md, structure.md)
├─ docs/
│  ├─ adr/                     # 0001-stack.md, 0002-arquetipo.md, 0003-cifrado.md ...
│  ├─ specs/<feature>/         # requirements.md, design.md, tasks.md (F0…F8, T-x.y)
│  ├─ threat-model.md          # STRIDE + OWASP LLM Top 10
│  └─ runbook.md               # deploy, rollback, rotación de llaves
├─ apps/web/                   # Next.js 16
│  ├─ apphosting.yaml          # runtime nodejs22, secretos referenciados a Secret Manager
│  ├─ next.config.ts           # headers de seguridad, serverExternalPackages
│  └─ src/
│     ├─ proxy.ts              # (ex middleware) sesión, CSP con nonce, redirecciones
│     ├─ app/
│     │  ├─ (public)/login/
│     │  ├─ (app)/dashboard/
│     │  ├─ (app)/runs/[runId]/  # vista en tiempo real de una corrida
│     │  ├─ (app)/approvals/     # human-in-the-loop
│     │  └─ api/                 # route handlers: session, webhooks firmados
│     ├─ actions/              # Server Actions: auth + Zod en cada una
│     ├─ components/
│     ├─ hooks/                # useRun(runId) con onSnapshot
│     └─ lib/
│        ├─ firebase/client.ts # SDK web + App Check
│        ├─ firebase/admin.ts  # import "server-only"; Admin SDK
│        └─ auth/session.ts    # crear/verificar session cookie
├─ packages/
│  ├─ agents/                  # núcleo, sin dependencias de Next
│  │  ├─ orchestrator/          # planner, state machine, budgets
│  │  ├─ agents/                # researcher/, executor/, reviewer/ (prompt + tools + schema)
│  │  ├─ tools/                 # registry tipado con Zod + allowlist por agente
│  │  ├─ guardrails/            # filtros de entrada/salida, detección de inyección
│  │  ├─ ports/                 # LlmPort, RunStorePort, ToolPort (hexagonal)
│  │  └─ adapters/              # genkit-gemini, anthropic, firestore-store, fake-llm
│  ├─ shared/                  # esquemas Zod, tipos, constantes
│  └─ crypto/                  # envelope encryption con Cloud KMS, HMAC
├─ functions/                  # Cloud Functions 2nd gen
│  └─ src/onRunCreated.ts      # trigger que ejecuta el orquestador
├─ harness/
│  ├─ evals/                   # datasets dorados + scorers por agente
│  ├─ fixtures/                # respuestas LLM grabadas para tests deterministas
│  └─ scripts/verify.sh        # typecheck + lint + tests + rules + evals smoke
├─ tests/
│  ├─ rules/                   # tests de Security Rules contra el emulador
│  └─ e2e/                     # Playwright
├─ firebase.json  firestore.rules  firestore.indexes.json  storage.rules
├─ .github/workflows/ci.yml    # verify + Semgrep + gitleaks + pnpm audit
└─ pnpm-workspace.yaml
```

Regla de dependencias: `apps/web` y `functions` dependen de `packages/*`; `packages/agents` nunca importa Next ni Firebase directamente, solo sus `ports`. Así el mismo orquestador corre en la Function, en tests con `fake-llm` y en evals.

## Harness engineering

El harness es todo lo que rodea al modelo para que su trabajo sea verificable: contratos, herramientas acotadas, límites y bucles de feedback automáticos. Aquí hay dos harness distintos y ambos se construyen desde la hora 0.

### 1. Harness de desarrollo (Claude Code / Kiro construyendo el MVP)

- **Un solo comando de verdad:** `pnpm verify` ejecuta typecheck, lint, tests unitarios, tests de Security Rules en emulador y un smoke de evals. Ninguna tarea se da por cerrada sin verde.
- **AGENTS.md como contrato:** stack y versiones, comandos, regla de dependencias, prohibiciones (no `NEXT_PUBLIC_` para secretos, no `dangerouslySetInnerHTML`, no tocar `firestore.rules` sin test, no instalar dependencias sin justificar en el PR).
- **Specs antes de código:** cada feature en `docs/specs/<feature>/` con requisitos en formato EARS, diseño y tareas numeradas `T-F.n` con criterio de aceptación.
- **Hooks:** tras cada edición, lint y typecheck del archivo; antes de commit, gitleaks; lectura de `.env*` bloqueada.
- **Sandbox local:** Firebase Emulator Suite + `fake-llm` con respuestas grabadas, para que los agentes de código prueben sin costo ni red.
- **ADR por decisión:** cada desvío del plan queda en `docs/adr/` con contexto, decisión y consecuencias.

### 2. Harness de ejecución (los agentes del producto)

- **Tools tipadas y con allowlist:** cada tool declara esquema Zod de entrada/salida, efectos (`read` | `write` | `external`) y qué agentes pueden usarla.
- **Presupuestos por corrida:** máximo de pasos, tokens, tiempo y costo en USD; al superarse la corrida pasa a `failed` con motivo.
- **Máquina de estados persistida:** `queued → planning → running → reviewing → done | failed | needs_approval`. Cada paso se guarda en `runs/{runId}/steps/{n}`, lo que permite reanudar e inspeccionar.
- **Salida estructurada:** todo agente responde JSON validado con Zod; si falla la validación se reintenta una vez con el error y luego se escala.
- **Revisión en dos capas:** guardrails deterministas (regex, listas, límites) primero y agente Reviewer después.
- **Humano en el bucle:** tools con efecto `write` o `external` generan una solicitud en `approvals/` y la corrida espera.
- **Evals en CI:** 15–20 casos dorados por agente con scorers (exactitud de esquema, uso correcto de tools, resistencia a inyección). Umbral mínimo para mergear.
- **Trazabilidad:** traceId por corrida propagado a Genkit, logs y documentos de Firestore.

## Seguridad de código

El principio rector es deny-by-default: el cliente solo lee lo suyo, y toda escritura sensible pasa por el servidor con el Admin SDK. Cada control tiene un test o un chequeo de CI que lo prueba.

| Riesgo | Control | Cómo se verifica |
| --- | --- | --- |
| Acceso no autorizado a datos | Security Rules deny-by-default; `runs`, `steps` y `approvals` legibles solo por su `ownerUid`, escribibles solo por el servidor | Tests de reglas en emulador (`tests/rules`) |
| Server Actions expuestas | Las Server Actions son endpoints públicos: cada una verifica la sesión y valida input con Zod | Test unitario por action sin sesión → 401 |
| Robo de sesión | Session cookie `HttpOnly`, `Secure`, `SameSite=Lax`, expiración corta; revocación con `revokeRefreshTokens` | E2E de logout y cookie inválida |
| Abuso de API y bots | App Check aplicado en Firestore, Storage y Functions; rate limit por `uid` (token bucket en Firestore) | Llamada sin token de App Check rechazada |
| XSS e inyección de HTML | CSP con nonce en `proxy.ts`, Markdown de agentes sanitizado, sin `dangerouslySetInnerHTML` | Regla de Semgrep + header verificado en E2E |
| Headers débiles | HSTS, `X-Content-Type-Options`, `frame-ancestors 'none'`, `Referrer-Policy` | Test sobre la respuesta de `/` |
| Filtración de secretos | Secret Manager vía `apphosting.yaml`; `import "server-only"`; nada secreto con prefijo `NEXT_PUBLIC_` | gitleaks en pre-commit y CI |
| Prompt injection (OWASP LLM01) | Contenido externo marcado como datos no confiables; allowlist de tools por agente; aprobación humana para efectos | Casos de inyección en evals |
| SSRF desde tools | Tool `fetch` solo a dominios en allowlist, sin IPs privadas ni metadata | Test con `169.254.169.254` → bloqueado |
| Abuso de costo del LLM | Presupuesto por corrida y cuota diaria por usuario | Test de budget excedido → `failed` |
| Cadena de suministro | Lockfile, `pnpm audit`, Dependabot, Next.js siempre en el último parche de seguridad | Job de CI; el equipo de Next publica parches de seguridad programados cada mes ([blog](https://nextjs.org/blog)) |
| Errores de código | TypeScript strict, ESLint, Semgrep (reglas OWASP) | Job de CI bloqueante |
| Datos personales en logs | Logger con redacción de campos (email, tokens); auditoría append-only en `audit/` | Test del redactor |

Archivo base de reglas (el resto se niega por defecto):

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    function signedIn() { return request.auth != null; }
    function isOwner(uid) { return signedIn() && request.auth.uid == uid; }

    match /runs/{runId} {
      allow read: if isOwner(resource.data.ownerUid);
      allow write: if false; // solo Admin SDK desde el servidor
      match /steps/{stepId} {
        allow read: if isOwner(get(/databases/$(db)/documents/runs/$(runId)).data.ownerUid);
        allow write: if false;
      }
    }
    match /{document=**} { allow read, write: if false; }
  }
}
```

## Cifrado y encriptación

Google ya cifra en tránsito y en reposo; el MVP agrega cifrado a nivel de campo para lo que no debe ser legible ni con acceso a la consola de Firestore. No se implementa criptografía propia: solo `node:crypto` y Cloud KMS.

| Capa | Qué se protege | Mecanismo |
| --- | --- | --- |
| En tránsito | Todo el tráfico | TLS gestionado por App Hosting + HSTS |
| En reposo (plataforma) | Firestore y Storage completos | Cifrado por defecto de Google Cloud |
| Nivel de campo | API keys de integraciones del usuario, PII, memoria sensible de agentes | Envelope encryption: AES-256-GCM con DEK por registro, DEK envuelta por una KEK en Cloud KMS |
| Contraseñas | Credenciales de login | Las gestiona Firebase Auth; el MVP nunca las ve |
| Tokens emitidos por la app | API tokens, links de invitación | Solo se guarda HMAC-SHA256 del token con un pepper en Secret Manager |
| Integridad | Webhooks entrantes y salientes | Firma HMAC-SHA256 + timestamp, comparación con `timingSafeEqual` |

Reglas del cifrado por sobre:

1. Generar una DEK aleatoria de 32 bytes por registro y un IV de 12 bytes por cifrado.
2. Usar AAD = `uid + ruta del documento`, para que un ciphertext copiado a otro documento no descifre.
3. Guardar `{ v, ct, iv, tag, wrappedDek, kmsKeyVersion }`; nunca la DEK en claro.
4. Rotación automática de la KEK en KMS cada 90 días; re-envolver DEK con un job, sin re-cifrar los datos.
5. Solo la cuenta de servicio del backend tiene `cloudkms.cryptoKeyEncrypterDecrypter` sobre esa llave.

```ts
// packages/crypto/src/envelope.ts
import "server-only";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { KeyManagementServiceClient } from "@google-cloud/kms";

const kms = new KeyManagementServiceClient();
const KEY = process.env.KMS_KEY_NAME!; // projects/.../cryptoKeys/field-kek

export async function seal(plain: string, aad: string) {
  const dek = randomBytes(32), iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", dek, iv).setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const [wrap] = await kms.encrypt({ name: KEY, plaintext: dek });
  dek.fill(0);
  return { v: 1, ct: ct.toString("base64"), iv: iv.toString("base64"),
    tag: c.getAuthTag().toString("base64"),
    wrappedDek: Buffer.from(wrap.ciphertext as Uint8Array).toString("base64") };
}

export async function open(box: Awaited<ReturnType<typeof seal>>, aad: string) {
  const [unwrap] = await kms.decrypt({ name: KEY, ciphertext: Buffer.from(box.wrappedDek, "base64") });
  const dek = Buffer.from(unwrap.plaintext as Uint8Array);
  const d = createDecipheriv("aes-256-gcm", dek, Buffer.from(box.iv, "base64"))
    .setAAD(Buffer.from(aad)).setAuthTag(Buffer.from(box.tag, "base64"));
  const out = Buffer.concat([d.update(Buffer.from(box.ct, "base64")), d.final()]).toString("utf8");
  dek.fill(0);
  return out;
}
```

Tests mínimos: round-trip, fallo con AAD distinta, fallo con tag alterado, y un test que recorre Firestore del emulador buscando el texto plano de prueba.

## Plan de 24 horas

Nueve fases con un criterio de salida verificable cada una; la seguridad y el harness entran temprano, no al final. Para una persona sola conviene partirlo en dos jornadas de 12 h (F0–F4 y F5–F8) con los agentes de código avanzando tareas acotadas entre medio.

| Fase | Horas | Entregable | Criterio de salida |
| --- | --- | --- | --- |
| F0 Setup | 0–1 | Repo pnpm, proyecto Firebase en plan Blaze, backend de App Hosting conectado a GitHub, emuladores, `AGENTS.md`, ADR-0001 | Hello world desplegado y `pnpm verify` en verde |
| F1 Identidad y base segura | 1–4 | Firebase Auth, session cookies, `proxy.ts` con CSP y headers, reglas deny-by-default, App Check | Tests de reglas pasan; ruta `/dashboard` exige sesión |
| F2 Núcleo de agentes | 4–9 | `packages/agents`: ports, orquestador, Researcher, Executor, Reviewer, tool registry, budgets, adaptador Genkit + `fake-llm` | Corrida completa en tests con `fake-llm` |
| F3 Runtime y tiempo real | 9–13 | Server Action `createRun`, Function `onRunCreated`, máquina de estados, pasos en Firestore, vista `/runs/[runId]` | E2E: crear corrida y ver pasos en vivo |
| F4 Cifrado y secretos | 13–16 | `packages/crypto` con KMS, Secret Manager en `apphosting.yaml`, campo cifrado de integraciones | Tests de round-trip; cero texto plano en Firestore |
| F5 Guardrails y evals | 16–19 | Guardrails deterministas, aprobaciones humanas, 15–20 casos dorados, casos de inyección | Evals sobre el umbral en CI |
| F6 UI | 19–21 | Dashboard, detalle de corrida, bandeja de aprobaciones, estados vacíos y errores | Flujo demo completo en el navegador |
| F7 Hardening | 21–23 | Semgrep, gitleaks, `pnpm audit`, rate limit, revisión del threat model | CI sin hallazgos críticos ni altos |
| F8 Release | 23–24 | Deploy a producción, smoke test, `runbook.md`, demo grabada | Checklist de release firmado |

## Prompts para Claude Code / Kiro

Pega primero el prompt maestro en una sesión nueva; luego un prompt por fase. Cada uno termina en `pnpm verify` y en un commit.

### Prompt maestro (F0)

```markdown
Eres el ingeniero principal de un MVP multi-agéntico. Stack fijo: Next.js 16 (App Router, TypeScript strict) en Firebase App Hosting (Node 22), Firebase Auth, Firestore, Storage, Cloud Functions 2nd gen, Genkit, Secret Manager, Cloud KMS, App Check. Monorepo pnpm: apps/web, packages/{agents,shared,crypto}, functions, harness, docs.

Tarea F0:
T-0.1 Crea la estructura de directorios exacta de docs/specs/mvp/design.md.
T-0.2 Escribe AGENTS.md con: comandos, regla de dependencias (packages/agents no importa Next ni Firebase), prohibiciones (secretos en NEXT_PUBLIC_, dangerouslySetInnerHTML, editar firestore.rules sin test, dependencias nuevas sin justificar).
T-0.3 Crea CLAUDE.md que solo diga "Lee y sigue AGENTS.md" y .kiro/steering con el mismo contenido.
T-0.4 Configura firebase.json con emuladores (auth, firestore, storage, functions) y harness/scripts/verify.sh (typecheck, lint, vitest, tests de reglas).
T-0.5 Crea docs/adr/0001-stack.md.
T-0.6 Página / mínima y apphosting.yaml con runtime nodejs22.

Reglas: no inventes versiones, usa las últimas estables con lockfile. No leas ni escribas .env. Al terminar ejecuta pnpm verify, muestra la salida y haz un commit por tarea.
```

### F1 — Identidad y base segura

```markdown
Lee AGENTS.md. Implementa F1:
T-1.1 lib/firebase/client.ts con App Check (reCAPTCHA Enterprise) y lib/firebase/admin.ts con import "server-only".
T-1.2 Login con Google y email; route handler api/session que cambia el ID token por una session cookie HttpOnly, Secure, SameSite=Lax, 5 días; logout con revokeRefreshTokens.
T-1.3 src/proxy.ts: exige sesión en (app)/*, CSP con nonce, HSTS, X-Content-Type-Options, frame-ancestors 'none', Referrer-Policy.
T-1.4 firestore.rules y storage.rules deny-by-default según docs/specs/mvp/design.md, con tests en tests/rules usando el emulador.
Criterio: tests de reglas en verde, /dashboard redirige sin sesión. pnpm verify y commit por tarea.
```

### F2 — Núcleo de agentes

```markdown
Lee AGENTS.md. Implementa F2 en packages/agents sin importar Next ni Firebase:
T-2.1 ports: LlmPort, RunStorePort, ToolPort; esquemas Zod en packages/shared.
T-2.2 Tool registry: cada tool declara input/output Zod, effect (read|write|external) y allowedAgents.
T-2.3 Orquestador con máquina de estados queued→planning→running→reviewing→done|failed|needs_approval y budgets (maxSteps, maxTokens, maxMs, maxUsd).
T-2.4 Agentes Researcher, Executor y Reviewer: prompt de sistema versionado, salida JSON validada con un reintento.
T-2.5 Adaptadores: genkit-gemini y fake-llm con fixtures en harness/fixtures.
Criterio: test de corrida completa con fake-llm y test de budget excedido. pnpm verify y commit por tarea.
```

### F3 — Runtime y tiempo real

```markdown
Lee AGENTS.md. Implementa F3:
T-3.1 Server Action createRun: verifica sesión, valida con Zod, aplica rate limit por uid, crea runs/{id} con el Admin SDK.
T-3.2 functions/src/onRunCreated.ts: trigger de Firestore que ejecuta el orquestador con el adaptador Firestore y escribe runs/{id}/steps/{n}; timeout y reintentos idempotentes.
T-3.3 Hook useRun(runId) con onSnapshot y página (app)/runs/[runId] que muestra estado y pasos.
T-3.4 E2E Playwright contra emuladores: login, crear corrida, ver pasos en vivo.
pnpm verify y commit por tarea.
```

### F4 — Cifrado y secretos

```markdown
Lee AGENTS.md y docs/adr/0003-cifrado.md. Implementa F4:
T-4.1 packages/crypto: seal/open con AES-256-GCM, DEK por registro envuelta con Cloud KMS, AAD = uid + ruta; HMAC-SHA256 para tokens y webhooks con timingSafeEqual.
T-4.2 Secretos del LLM y del pepper en Secret Manager referenciados en apphosting.yaml; ningún secreto en el repo.
T-4.3 Colección integrations/{id} que guarda la API key del usuario solo cifrada.
T-4.4 Tests: round-trip, AAD distinta falla, tag alterado falla, búsqueda de texto plano en el emulador da cero.
pnpm verify y commit por tarea.
```

### F5 a F8 — Guardrails, UI, hardening y release

```markdown
Lee AGENTS.md. Implementa en orden, una tarea por commit:
T-5.1 Guardrails deterministas de entrada/salida y marcado de contenido externo como no confiable.
T-5.2 approvals/{id}: tools con effect write|external pausan la corrida en needs_approval; UI de aprobación.
T-5.3 harness/evals: 15–20 casos dorados por agente + 5 de prompt injection; scorer y umbral en CI.
T-6.1 Dashboard, detalle de corrida y bandeja de aprobaciones con estados vacíos y de error.
T-7.1 CI: Semgrep (reglas OWASP), gitleaks, pnpm audit; rate limit verificado; actualiza docs/threat-model.md.
T-8.1 Deploy a producción por App Hosting, smoke test y docs/runbook.md (deploy, rollback, rotación de llaves).
Detente y pregúntame antes de cualquier acción irreversible en producción.
```

## ADRs, riesgos y alcance

### Decisiones de arquitectura

| ADR | Decisión | Alternativa descartada |
| --- | --- | --- |
| 0001 | Next.js 16 + Firebase | LAMP, MEAN, MERN, XAMPP |
| 0002 | Monolito modular con orquestador–trabajadores y puertos/adaptadores | Microservicios por agente |
| 0003 | Envelope encryption con Cloud KMS a nivel de campo | Cifrado solo de plataforma |
| 0004 | Corridas largas en Cloud Functions disparadas por Firestore | Ejecutar agentes dentro del request HTTP |
| 0005 | Genkit detrás de `LlmPort` | Acoplar el código al SDK de un proveedor |

### Riesgos

| Riesgo | Impacto | Mitigación |
| --- | --- | --- |
| Next.js 16 no figura aún como versión activa en la tabla de soporte de App Hosting | Build o runtime con comportamiento en preview | Validar en F0 con un deploy real; si falla, fijar la última versión soportada o desplegar el contenedor en Cloud Run |
| Corridas que exceden el timeout de la Function | Corridas cortadas a medias | Pasos idempotentes y reanudables; dividir en una Function por paso si hace falta |
| Costo del LLM | Facturación inesperada en plan Blaze | Budgets por corrida, cuota diaria y alerta de presupuesto en GCP |
| Reglas de Firestore mal escritas | Exposición de datos | Ninguna regla sin test; escrituras solo por servidor |
| Cansancio en 24 h seguidas | Errores de seguridad al final | Dos jornadas de 12 h y hardening antes de la UI fina si hay atraso |

### Fuera del MVP

- Multi-tenant con organizaciones y roles avanzados.
- Facturación y planes.
- Búsqueda vectorial y memoria a largo plazo de agentes.
- Marketplace de tools o agentes creados por usuarios.

### Fuentes

- [Next.js 16.5](https://nextjs.org/blog/next-16-5)
- [Blog de Next.js: calendario de releases de seguridad](https://nextjs.org/blog)
- [Firebase App Hosting: frameworks y runtimes](https://firebase.google.com/docs/app-hosting/frameworks-tooling)
- [Codelab: Next.js en Firebase App Hosting](https://firebase.google.com/codelabs/firebase-nextjs-dev-events?hl=en)
