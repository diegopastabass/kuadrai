import "server-only";
/**
 * SOLO demo (proveedor mock con la demo permitida): cuando "Simular pago (demo)"
 * deja un cobro pagado, deja también el abono en la cartola, como si el banco ya
 * lo hubiera informado. Así el flujo de la demo llega a "Conciliado" con el
 * motor de siempre (la referencia del cobro va en la glosa).
 *
 * - No marca nada como pagado ni concilia: solo agrega un movimiento
 *   `sin_conciliar` que el motor cruza cuando la persona busca coincidencias.
 * - Idempotente: id determinista por cobro (`mvd-<cobroId>`); si ya existe, no hace nada.
 * - Movimiento + auditoría en la misma transacción. Glosa sin datos personales.
 */
import { BankMovementSchema, COLLECTIONS, type Charge } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { hoySantiago } from "../documentos/vencimientos";
import { proveedorMock } from "./proveedor";

export const CARTOLA_ABONOS_DEMO = "cartola-abonos-demo";
export const BANCO_DEMO = "Banco demo";

/** Id del movimiento de demo de un cobro. */
export const idAbonoDemo = (cobroId: string) => `mvd-${cobroId}`;

/** Glosa del abono: la referencia del cobro, como la escribe un banco al recibir una transferencia. */
export const glosaAbonoDemo = (referencia: string) => `ABONO DEMO TRANSF REF ${referencia}`;

/**
 * Agrega el abono de un cobro pagado. Devuelve `true` si lo creó, `false` si no
 * correspondía (otro estado, no es del mock) o ya existía. Quien llama ya verificó
 * la sesión y que el cobro es del usuario; la demo se vuelve a verificar aquí.
 */
export async function registrarAbonoDemo(uid: string, cobro: Pick<Charge, "id" | "ownerUid" | "referencia" | "monto" | "estado" | "provider">, ahora: number = Date.now()): Promise<boolean> {
  if (cobro.ownerUid !== uid || cobro.provider !== "mock" || cobro.estado !== "pagado" || cobro.monto <= 0) return false;
  // Defensa en profundidad: aunque quien llama ya lo verificó, fuera de la demo
  // (Payku configurado o nube sin KUADRAI_DEMO) esto no existe.
  if (!proveedorMock()) return false;
  const db = firestoreAdmin();
  const id = idAbonoDemo(cobro.id);
  const ref = db.collection(COLLECTIONS.bankMovements).doc(id);
  const movimiento = BankMovementSchema.parse({
    id,
    ownerUid: uid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    fecha: hoySantiago(ahora),
    monto: cobro.monto,
    glosaEnmascarada: glosaAbonoDemo(cobro.referencia),
    banco: BANCO_DEMO,
    cartolaId: CARTOLA_ABONOS_DEMO,
    estado: "sin_conciliar",
  });
  return db.runTransaction(async (tx) => {
    const existente = await tx.get(ref);
    if (existente.exists) return false;
    const cabeza = await leerCabeza(tx, uid);
    tx.create(ref, movimiento);
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "cartola.abono_demo",
        recurso: { coleccion: COLLECTIONS.bankMovements, id },
        resultado: "ok",
        motivo: `cobro=${cobro.id};demo=1`,
      },
      cabeza,
    );
    return true;
  });
}
