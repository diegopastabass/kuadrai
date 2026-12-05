# ADR-0001 — Stack: Next.js 16 + Firebase

- Estado: aceptado · 2026-12-05
- Fuente: `docs/specs/mvp/design.md` (documento de stack del equipo)

## Contexto
MVP multi-agéntico en menos de 24 h para el track Fintech y Dinero, con 4 personas y sin tiempo para operar servidores.

## Decisión
Monorepo pnpm con Next.js 16.5 (App Router, TypeScript strict) en Firebase App Hosting (Node 22), Firebase Auth con session cookies, Firestore + Security Rules, Cloud Storage, Cloud Functions 2nd gen, Genkit detrás de `LlmPort`, Secret Manager, Cloud KMS, App Check, Zod, Vitest, Playwright y Emulator Suite.

Versiones fijadas el 2026-12-05: next 16.5.0, react 19.3.1, typescript 5.9 (no 7.x: se evita el riesgo del compilador nativo nuevo con Next), vitest 5.1.2, firebase-tools 15.38.1, firebase 13.4.0, eslint 10.

## Consecuencias
- Un solo deploy web; los agentes corren en Functions fuera del request HTTP.
- Riesgo abierto: App Hosting aún lista Next.js 15.2.x como versión activa. Se valida con un deploy real en F0; mitigación: fijar la última soportada o desplegar el contenedor en Cloud Run.
- `@firebase/rules-unit-testing` 6 exige Node ≥ 24.12: en CI, `verify` corre en Node 24 y `build` en Node 22 (runtime de App Hosting). En local sirve Node 24 o superior.
- Emuladores con el proyecto `demo-kuadrai` (no requiere proyecto real ni credenciales). Los tests de reglas necesitan Java 21.
