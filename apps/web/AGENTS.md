<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Autorización: patrón DAL con `requerirSesion()` (T-05)

- La **frontera de seguridad** es `requerirSesion()` de `src/lib/auth/session.ts`: verifica la session cookie (firma + revocación) y, si no hay sesión, redirige a `/login?next=…` (saneado). Devuelve `{ uid, roles }`.
- **Toda** página, route handler, Server Action y función de acceso a datos llama `requerirSesion()` (o `verificarSesion()` cuando debe responder 401 en vez de redirigir, p. ej. un route handler JSON) y autoriza con el `uid`/`roles` que devuelve, nunca con datos del cliente.
- `src/proxy.ts` y el layout de `(app)` son **UX, no frontera**: el proxy solo mira si existe la cookie y el layout no se re-renderiza en cada navegación ni cubre handlers ni actions.
- Con `cacheComponents`, la llamada va dentro de un `<Suspense>`; `verificarSesion` usa React `cache`, así que repetirla en el mismo render no cuesta otra verificación.
