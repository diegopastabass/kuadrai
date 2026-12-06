# ADR-0010 — Web de la demo en Render; Firebase solo para Auth y Firestore

- Estado: aceptado · 2026-12-06 · decisión del equipo
- Reemplaza: el hosting en Firebase App Hosting de `docs/deploy.md` (T-49). Ajusta ADR-0009 (dónde vive la KEK).
- Relacionado: ADR-0007 (costo mínimo), ADR-0008 (PayOut sandbox), ADR-0009 (KEK), `docs/deploy-render.md`, `render.yaml`.

## Contexto
El primer deploy iba a App Hosting (Cloud Run), que exige Blaze, Cloud Build, Artifact Registry y Secret Manager en el proyecto `kuadrai`, que administra otra persona. El equipo decidió servir la app Next.js desde **Render** y dejar en **Firebase** solo lo que la app usa de verdad: Authentication y Firestore (con sus reglas e índices). Storage y Functions no se usan hoy.

## Decisión
- **Render** (servicio web Node, plan `free`, región `ohio`, deploys manuales) corre `next start` del monorepo. Configuración en `render.yaml` (Blueprint).
- **Firebase** sigue con Auth, Firestore, reglas e índices (`firebase deploy --only firestore:rules,firestore:indexes`). El proyecto puede quedar en **Spark** (sin costo) mientras no se use Storage, Functions ni Secret Manager.
- **Admin SDK**: sin ADC de la plataforma, usa una cuenta de servicio dedicada `kuadrai-render` con roles mínimos (`Firebase Authentication Admin`, `Cloud Datastore User`). Su JSON se sube a Render como **Secret File** `firebase-admin.json` y `GOOGLE_APPLICATION_CREDENTIALS` apunta a `/etc/secrets/firebase-admin.json`. `lib/firebase/admin.ts` no cambia (`initializeApp()` sin argumentos).
- **Config web pública**: `NEXT_PUBLIC_FIREBASE_*` como variables de Render (se leen en el build). `FIREBASE_WEBAPP_CONFIG` queda solo como respaldo para App Hosting.
- **Secretos** (KEK, peppers, tokens de Payku sandbox): variables de entorno secretas de Render. La KEK y los peppers se generan con `deploy/render/generar-secretos.ps1` (portapapeles, nunca pantalla ni disco) y se guardan también en el gestor de contraseñas del equipo, porque el seed remoto necesita los mismos valores.
- **Detección de la nube**: Render define `RENDER=true`. `enPlataforma` y los guardas equivalentes en `packages/` (KEK de prueba, open finance, PayOut sandbox, WhatsApp) ahora reconocen `RENDER` además de `K_SERVICE` y `FIREBASE_APP_HOSTING`. Sin esto, en Render el modo demo quedaba apagado y se permitían los hosts del mock de pagos.

### Alternativas

| Opción | Costo | Por qué sí / no |
|---|---|---|
| **Render free + Firebase Spark (elegida)** | 0 | Sin Blaze ni recursos de GCP que cuesten. Contras: duerme tras 15 min (arranque en frío de ~1 min), 512 MB de RAM, sin escalar |
| Render Starter (US$7/mes) + Firebase Spark | ~US$7/mes prorrateado | No duerme. Útil para el día de la presentación; **requiere aprobación** (gasto) |
| Firebase App Hosting (`docs/deploy.md`) | ~0 con la prueba de GCP | Exige Blaze y acceso de administrador al proyecto; queda como plan B documentado |

## Consecuencias
- La KEK pasa de Secret Manager a una variable secreta de Render: la puede leer quien tenga acceso al servicio en Render y quien pueda desplegar `main`. Sigue siendo **solo para datos sintéticos**; antes de datos reales, migrar a Cloud KMS (plan en ADR-0009).
- La llave JSON de la cuenta de servicio es una credencial de larga duración: rol mínimo, una sola llave, se borra del disco tras subirla y se revoca al terminar la hackathon.
- **No apto para datos reales**: KEK y peppers en variables de un tercero y llave JSON de larga duración. Antes de datos de personas reales: Cloud KMS y federación de identidad o un hosting en GCP.
- `X-Forwarded-For` en Render tiene otra cantidad de proxies que en Google: `render.yaml` fija `KUADRAI_PROXY_HOPS=1` y se confirma en el primer deploy.
- Render registra las rutas de las peticiones en sus logs; no hay exclusión como en Cloud Logging. Las URLs con token (`/confirmar/<token>`, `t=` de Payku) pueden quedar en los logs de Render, visibles solo para el equipo. Aceptable con datos sintéticos.
- Con el plan free, un webhook de Payku puede llegar con el servicio dormido y tardar ~1 min. El cobro no se pierde: la app reconsulta en "Actualizar estado".
- El mock de pagos guarda cobros en memoria: se pierden cuando el servicio se duerme (igual que en Cloud Run con `minInstances: 0`).
