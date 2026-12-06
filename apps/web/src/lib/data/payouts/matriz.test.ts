/**
 * T-48: recorrido EXHAUSTIVO de la máquina de estados del payout a través del
 * servidor real (`aplicarEstadoPayout`, `reconsultarPayout`,
 * `resolverPayoutFallidoManual`), con Firestore en memoria y la auditoría real.
 *
 * Para cada estado de origen × destino × camino (servidor, reconsulta, manual) ×
 * mandato (vigente con cupo, revocado con `usadoTotal` menor que el pago), y
 * aplicando la MISMA operación dos veces, se verifican las invariantes de plata:
 * - `success` solo llega por una reconsulta verificada;
 * - un estado terminal no cambia nunca (ni el payout, ni el pago, ni el mandato, ni el cobro);
 * - el pago queda `pagado_por_usuario` y el cobro `pagado` solo con el payout en `success`;
 * - la reserva del mandato se libera a lo más una vez, nunca sube y nunca queda negativa;
 * - la cadena de auditoría queda íntegra.
 * Datos 100 % sintéticos.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { EstadoPayoutSchema, type AuditEvent, type EstadoPayout } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";
import type { ConsultorPayout } from "./estados";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("./proveedor", () => ({
  obtenerProveedorPayout: () => {
    throw new Error("el test debe inyectar el proveedor");
  },
}));

const { aplicarEstadoPayout, reconsultarPayout, resolverPayoutFallidoManual } = await import("./estados");
const { ESTADOS_TERMINALES_PAYOUT, ESTADOS_PAYKU } = await import("./politica");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const PYME = "u-pyme";
const PP = "pp-chg_1";
const MONTO = 2000;
const ESTADOS = EstadoPayoutSchema.options;

type Camino = "servidor" | "reconsulta" | "manual";
interface Mandato {
  nombre: string;
  estado: "vigente" | "revocado";
  usadoTotal: number;
}
const MANDATOS: Mandato[] = [
  { nombre: "mandato vigente con cupo", estado: "vigente", usadoTotal: 12_000 },
  { nombre: "mandato revocado con usado < monto", estado: "revocado", usadoTotal: 1_500 },
];

function sembrar(desde: EstadoPayout, m: Mandato, conIdentificador: boolean) {
  const payout: Datos = {
    id: PP,
    ownerUid: PYME,
    creadoEn: T0 - 600_000,
    actualizadoEn: T0 - 600_000,
    preparedPaymentId: PP,
    chargeId: "chg_1",
    cobradorId: "u-cami",
    payoutAccountId: "pa-1",
    monto: MONTO,
    estado: desde,
    firmaHash: "a".repeat(64),
    ...(conIdentificador ? { identificadorPayout: "po123" } : {}),
  };
  h.fs = crearFirestoreMemoria({
    payouts: { [PP]: payout },
    preparedPayments: {
      [PP]: {
        id: PP,
        ownerUid: PYME,
        creadoEn: T0 - 900_000,
        actualizadoEn: T0 - 900_000,
        chargeId: "chg_1",
        cobradorId: "u-cami",
        monto: MONTO,
        mandateId: "m-1",
        verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
        puntajeRiesgo: 0,
        motivosBloqueo: [],
        estado: "listo",
      },
    },
    mandates: {
      "m-1": {
        id: "m-1",
        ownerUid: PYME,
        creadoEn: T0 - 1e6,
        actualizadoEn: T0 - 1e6,
        operaciones: ["aceptar_cobro"],
        contraparteIds: ["u-cami"],
        maxPorOperacion: 100_000,
        maxTotal: 500_000,
        usadoTotal: m.usadoTotal,
        vigenteHasta: "2027-12-31",
        proposito: "Honorarios",
        firma: "jws.de.prueba",
        estado: m.estado,
        textoLegible: "Mandato de prueba",
      },
    },
    charges: {
      chg_1: {
        id: "chg_1",
        ownerUid: "u-cami",
        creadoEn: T0 - 1e6,
        actualizadoEn: T0 - 1e6,
        referencia: "KUA-ABCDEF",
        provider: "payku",
        providerId: "trx_1",
        url: "https://des.payku.cl/gateway/trx_1",
        monto: MONTO,
        asunto: "Honorarios",
        estado: "enviado",
        origen: { tipo: "acuerdo", id: "agr-1" },
      },
    },
  });
}

function consultor(estado: EstadoPayout): ConsultorPayout {
  return { nombre: "payku", consultarPayout: vi.fn(async (id: string) => ({ identificadorPayout: id, estado, order: PP, monto: MONTO })) };
}

async function operar(camino: Camino, hacia: EstadoPayout) {
  if (camino === "servidor") return aplicarEstadoPayout(PP, hacia, "prueba");
  if (camino === "manual") return resolverPayoutFallidoManual(PP);
  // Sin enfriamiento: la segunda llamada también consulta (prueba la idempotencia real).
  return reconsultarPayout(PP, { proveedor: consultor(hacia), enfriamientoMs: 0 });
}

const foto = () => ({
  payout: h.fs.leer("payouts", PP)!.estado as EstadoPayout,
  pp: h.fs.leer("preparedPayments", PP)!.estado as string,
  usado: h.fs.leer("mandates", "m-1")!.usadoTotal as number,
  cobro: h.fs.leer("charges", "chg_1")!.estado as string,
});

function cadenaIntegra() {
  const eventos = (Object.values(h.fs.docs("audit")) as AuditEvent[]).filter((e) => e.ownerUid === PYME).sort((a, b) => a.id.localeCompare(b.id));
  const cabeza = h.fs.leer("auditHeads", PYME) as { hash: string } | undefined;
  return eventos.length === 0 || verificarCadena(eventos, { cabezaEsperada: cabeza!.hash }).ok;
}

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => vi.setSystemTime(T0));

const casos: Array<[Camino, EstadoPayout, EstadoPayout, Mandato, boolean]> = [];
for (const m of MANDATOS) {
  for (const desde of ESTADOS) {
    for (const hacia of ESTADOS) casos.push(["servidor", desde, hacia, m, true]);
    for (const hacia of ESTADOS_PAYKU) casos.push(["reconsulta", desde, hacia, m, true]);
    // Manual: sin identificador (lo que permite cerrarlo) y con identificador (requiere reconsulta).
    casos.push(["manual", desde, "fallido", m, false], ["manual", desde, "fallido", m, true]);
  }
}

// La lista se fija aquí y no se toma del código de producción: si alguien saca un
// estado de ESTADOS_TERMINALES_PAYOUT, este test falla en vez de adaptarse.
it("los estados terminales siguen siendo exactamente estos", () => {
  expect([...ESTADOS_TERMINALES_PAYOUT].sort()).toEqual(["banking_error", "fallido", "fraud_prevention", "success"]);
});

describe("matriz origen × destino × camino × mandato (dos veces cada una)", () => {
  it.each(casos)("%s: %s → %s (%o, identificador=%s)", async (camino, desde, hacia, m, conId) => {
    sembrar(desde, m, conId);
    const antes = foto();
    await operar(camino, hacia);
    const primera = foto();
    vi.setSystemTime(T0 + 60_000);
    await operar(camino, hacia);
    const despues = foto();

    // 1. Un terminal no cambia nada.
    if (ESTADOS_TERMINALES_PAYOUT.has(desde)) expect(despues).toEqual(antes);
    // 2. success solo por una reconsulta (y solo si Payku lo dijo).
    if (despues.payout === "success" && desde !== "success") {
      expect(camino).toBe("reconsulta");
      expect(hacia).toBe("success");
    }
    // 3. Pagado y cobro marcado solo con el payout en success.
    if (despues.pp === "pagado_por_usuario") expect(despues.payout).toBe("success");
    if (despues.cobro === "pagado") expect(despues.payout).toBe("success");
    if (despues.payout === "success" && desde !== "success") expect(despues.pp).toBe("pagado_por_usuario");
    // 4. Reserva: nunca sube, nunca negativa, liberada a lo más una vez (la segunda vez no toca nada).
    expect(despues.usado).toBeGreaterThanOrEqual(0);
    expect(despues.usado).toBeLessThanOrEqual(antes.usado);
    expect([antes.usado, Math.max(0, antes.usado - MONTO)]).toContain(despues.usado);
    expect(despues.usado).toBe(primera.usado);
    // 5. Una reserva liberada implica que el pago ya no está listo (no puede pagarse con el cupo devuelto).
    if (despues.usado !== antes.usado) expect(despues.pp).toBe("bloqueado");
    // 6. Si el payout no cambió, el pago y el mandato tampoco.
    if (despues.payout === antes.payout) expect({ pp: despues.pp, usado: despues.usado, cobro: despues.cobro }).toEqual({ pp: antes.pp, usado: antes.usado, cobro: antes.cobro });
    // 7. Auditoría íntegra.
    expect(cadenaIntegra()).toBe(true);
  });
});
