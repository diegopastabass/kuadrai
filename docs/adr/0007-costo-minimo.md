# ADR-0007 — Costo mínimo: Blaze con la prueba gratuita de Google Cloud

- Estado: aceptado · 2026-12-05 · decisión del líder de integración

## Contexto
El plan Spark (gratis, sin facturación) no soporta App Hosting, Cloud Functions 2nd gen, Secret Manager, Cloud KMS ni buckets nuevos de Cloud Storage, que son piezas del documento de stack. El equipo quiere costo cero o el mínimo posible.

## Decisión
El proyecto Firebase usa **Blaze vinculado a la cuenta de facturación de la prueba gratuita de Google Cloud** (créditos para cuentas nuevas; la cuenta de prueba no cobra salvo que se active a pago a mano: confirmar las condiciones vigentes en la consola). Regla del equipo: **si algo cuesta, se busca primero la alternativa más barata** y se anota aquí.

## Medidas de costo

| Servicio | Medida | Por qué |
|---|---|---|
| Presupuesto GCP | Alertas al 50/90/100 % de US$10 | Enterarse antes de gastar créditos |
| Región | `us-central1` para App Hosting, Functions y Firestore (`nam5` o `us-central1`) | Las cuotas gratuitas de Functions/Cloud Run aplican en regiones de nivel 1; las de Sudamérica son más caras. La ley chilena no exige residencia local; queda en `PRIVACY.md` |
| App Hosting (Cloud Run) | `minInstances: 0`, `maxInstances: 1`, 1 vCPU, 512 MiB | Sin instancias ociosas; una basta para la demo |
| Cloud Functions | `minInstances: 0`, `maxInstances: 2`, timeout acotado, presupuestos por corrida | Sin costo en reposo |
| Firestore | Cuota gratuita diaria; listeners `onSnapshot` solo en vistas activas; índices mínimos | La demo cabe en la cuota |
| Cloud Storage | Límite de tamaño por upload; ciclo de vida que borra subidas de prueba a los 7 días | Pocos MB |
| Secret Manager | Solo los secretos necesarios (Payku ×2, LLM, pepper) | Entran en la cuota gratuita de versiones activas |
| Cloud KMS | **Una** llave (`field-kek`), rotación cada 90 días | Costo de centavos al mes; en local y en CI se usa una KEK de prueba en memoria, sin KMS |
| App Check | reCAPTCHA Enterprise dentro de su cuota gratuita | — |
| Artifact Registry | Política de limpieza: conservar las 3 últimas imágenes | Las imágenes de App Hosting se acumulan |
| Cloud Build | Builds solo en rollouts manuales (rollouts automáticos desactivados) | Menos minutos de build |
| LLM | Desarrollo y CI con `fake-llm` (costo 0). Demo con Gemini Flash vía Vertex AI pagado con créditos y presupuesto diario por usuario | La capa gratuita de la API de Gemini puede usar los datos para mejorar productos: no calza con el eje de privacidad. Solo se permite en desarrollo con datos 100 % sintéticos |
| Payku | Ambiente de desarrollo (sandbox), sin costo | — |
| Emuladores | Todo el desarrollo y los tests corren en Emulator Suite (`demo-kuadrai`) | No consume nada en la nube |

## Consecuencias
- El stack del documento queda intacto.
- Al terminar la hackathon: bajar `maxInstances` a 0 o borrar el backend, y desvincular la facturación si no se sigue.
- Cualquier servicio nuevo que cueste requiere una fila en esta tabla antes de activarlo.
