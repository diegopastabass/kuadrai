/**
 * GET /api/salud → 200 `{ ok: true }`. Health check de Render (`healthCheckPath`
 * en render.yaml, ADR-0010). No toca Firestore ni secretos y no devuelve datos
 * del entorno: solo dice que el proceso de Next responde.
 */
export function GET(): Response {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
