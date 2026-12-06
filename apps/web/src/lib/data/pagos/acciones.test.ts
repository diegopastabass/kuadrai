/**
 * Pagos preparados (T-10c) con Firestore en memoria, la auditoría REAL, el
 * evaluador y `verificarMandato` reales. Solo se reemplazan la sesión, el Admin
 * SDK, el pepper y `next/cache`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { COLLECTIONS, PreparedPaymentSchema, type AuditEvent, type PreparedPayment } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-rodrigo", roles: ["pyme"] } as { uid: string; roles: string[] } | null,
  refresh: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fpagos" });
    return h.sesion;
  },
}));
vi.mock("@/lib/crypto/sealer", () => ({ pepperTokens: () => "pepper-tokens-de-prueba-para-mandatos-0123456789" }));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));

const { prepararPagos, revisarPago } = await import("./acciones");
const { listarPagosPreparados } = await import("./consultas");
const { revocarMandato } = await import("../mandatos/acciones");
const { firmarMandatoDeSesion } = await import("../mandatos/firma");

const PYME = "u-rodrigo";
const OTRA = "u-otra-pyme";
const DIEGO = "u-diego";
const T0 = Date.parse("2026-12-05T15:00:00Z");
const DIA = 86_400_000;
const MONTO = 216_112; // líquido de una BHE de $255.000
const URL_PAGO = "https://des.payku.cl/checkout/abc123";

const doc = (id: string, owner: string, dias = -10) => ({ id, ownerUid: owner, creadoEn: T0 + dias * DIA, actualizadoEn: T0 + dias * DIA });

function sembrarBase(o: { monto?: number; cruce?: "calza" | "no_calza"; confirmar?: boolean } = {}) {
  const monto = o.monto ?? MONTO;
  h.fs.sembrar(COLLECTIONS.users, DIEGO, { uid: DIEGO, nombreVisible: "Diego · Desarrollador freelance", rutSealed: { ct: "secreto" } });
  h.fs.sembrar(COLLECTIONS.agreements, "agr-1", {
    ...doc("agr-1", DIEGO, -60),
    freelancerUid: DIEGO,
    clienteId: "cp-austral",
    clienteUid: PYME,
    servicio: "Portal",
    tarifa: { unidad: "dia", monto: 85_000 },
    periodo: { desde: "2026-10-01", hasta: "2027-01-31" },
    diasHabilesSolamente: true,
    permiteMedioDia: true,
    permiteHorasExtra: false,
    clienteRetiene: true,
    requiereBte: false,
    estado: "activo",
    origen: "manual",
  });
  const fechas = ["2026-11-24", "2026-11-25", "2026-11-26"];
  fechas.forEach((fecha, i) =>
    h.fs.sembrar(COLLECTIONS.services, `svc-${i}`, { ...doc(`svc-${i}`, DIEGO, -12), agreementId: "agr-1", fecha, cantidad: 1, estado: "confirmado", confirmationId: "conf-1" }),
  );
  h.fs.sembrar(COLLECTIONS.confirmations, "conf-1", {
    ...doc("conf-1", DIEGO, -9),
    agreementId: "agr-1",
    entryIds: ["svc-0", "svc-1", "svc-2"],
    tokenHash: "a".repeat(64),
    expiraEn: T0,
    ...(o.confirmar === false ? { decision: "pendiente", entryIdsConfirmados: [] } : { usadoEn: T0 - 8 * DIA, decision: "confirmado", entryIdsConfirmados: ["svc-0", "svc-1", "svc-2"] }),
  });
  h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", {
    ...doc("rcpt-1", DIEGO, -5),
    tipo: "BHE",
    folio: "123",
    fechaEmision: "2026-11-30",
    agreementId: "agr-1",
    periodo: { desde: "2026-11-24", hasta: "2026-11-26" },
    bruto: 255_000,
    retencion: 255_000 - monto,
    liquido: monto,
    tasaBp: 1525,
    conRetencion: true,
    origen: "mock",
    cruce: { estado: o.cruce ?? "calza", diferencias: [] },
  });
  h.fs.sembrar(COLLECTIONS.charges, "chg-1", {
    ...doc("chg-1", DIEGO, -3),
    referencia: "KUA-ABCDEF",
    provider: "payku",
    providerId: "trx_1",
    url: URL_PAGO,
    monto,
    asunto: "Honorarios",
    estado: "enviado",
    origen: { tipo: "acuerdo", id: "agr-1" },
    pagadorNombre: "Mantenciones Austral",
    pagadorEmailSealed: { v: 1, ct: "CIFRADO", iv: "x", tag: "y", wrappedDek: "z", kmsKeyVersion: "local/1" },
  });
}

function sembrarMandato(extra: Datos = {}, id = "mdt-1") {
  const base = {
    ...doc(id, PYME, -2),
    operaciones: ["aceptar_cobro" as const],
    contraparteIds: [DIEGO],
    maxPorOperacion: 450_000,
    maxTotal: 1_500_000,
    usadoTotal: 0,
    vigenteHasta: "2026-12-31",
    proposito: "el portal",
    estado: "vigente" as const,
    textoLegible: "kuadrAI puede preparar pagos hasta $450.000 a Diego por el portal, hasta el 31/12/2026; tú confirmas cada pago.",
    ...extra,
  };
  h.fs.sembrar(COLLECTIONS.mandates, id, { ...base, firma: firmarMandatoDeSesion(PYME, base, T0 - 2 * DIA) });
}

const pago = () => h.fs.leer(COLLECTIONS.preparedPayments, "pp-chg-1") as PreparedPayment | undefined;
const eventos = (owner: string) => (Object.values(h.fs.docs(COLLECTIONS.audit)) as AuditEvent[]).filter((e) => e.ownerUid === owner).sort((a, b) => a.id.localeCompare(b.id));
const cadenaOk = (owner: string) => {
  const cabeza = h.fs.leer(COLLECTIONS.auditHeads, owner) as { hash: string; n: number };
  return verificarCadena(eventos(owner), { cabezaEsperada: cabeza.hash }).ok;
};
const usado = (id = "mdt-1") => h.fs.leer(COLLECTIONS.mandates, id)!.usadoTotal;
/** Avanza el reloj lo justo para salir del límite de 1 revisión cada 10 s. */
const pasar = () => vi.setSystemTime(Date.now() + 11_000);
const formulario = (chargeId: string) => {
  const f = new FormData();
  f.set("chargeId", chargeId);
  return f;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  h.fs = crearFirestoreMemoria();
  h.sesion = { uid: PYME, roles: ["pyme"] };
  h.refresh.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sin sesión", () => {
  it("las acciones y la consulta exigen sesión y no escriben", async () => {
    sembrarBase();
    sembrarMandato();
    h.sesion = null;
    await expect(prepararPagos()).rejects.toThrow("NEXT_REDIRECT");
    await expect(revisarPago(formulario("chg-1"))).rejects.toThrow("NEXT_REDIRECT");
    await expect(listarPagosPreparados(PYME)).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits.length).toBe(0);
  });
});

describe("prepararPagos", () => {
  it("deja listo un pago que pasa todo, reserva el monto en el mandato y audita pago.preparar", async () => {
    sembrarBase();
    sembrarMandato();
    const r = await prepararPagos();
    expect(r).toEqual({ ok: true, mensaje: "Revisamos 1 cobro: 1 listo para pagar y 0 bloqueados." });
    const p = PreparedPaymentSchema.parse(pago());
    expect(p).toMatchObject({
      ownerUid: PYME,
      chargeId: "chg-1",
      cobradorId: DIEGO,
      monto: MONTO,
      mandateId: "mdt-1",
      estado: "listo",
      puntajeRiesgo: 0,
      motivosBloqueo: [],
      verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
    });
    expect(usado()).toBe(MONTO);

    const evs = eventos(PYME);
    expect(evs.map((e) => [e.accion, e.resultado, e.mandateId])).toEqual([["pago.preparar", "ok", "mdt-1"]]);
    expect(evs[0]!.motivo).toBe("estado=listo;servicios=1;documento=1;riesgo=1;mandato=1;segunda=no_requerida;puntaje=0");
    // Sin PII ni montos (se excluyen los hashes: son hex y pueden contener dígitos al azar).
    const sinHashes = evs.map((e) => ({ ...e, hash: undefined, prevHash: undefined }));
    expect(JSON.stringify(sinHashes)).not.toMatch(/Diego|Austral|216|\$/);
    expect(cadenaOk(PYME)).toBe(true);
    // El pago, la reserva y el evento van en la misma transacción.
    const lote = h.fs.commits.find((l) => l.some((w) => w.col === COLLECTIONS.preparedPayments))!;
    expect(lote.map((w) => w.col).sort()).toEqual([COLLECTIONS.audit, COLLECTIONS.auditHeads, COLLECTIONS.mandates, COLLECTIONS.preparedPayments].sort());

    // Repetir sin cambios no escribe ni hace crecer la auditoría ni la reserva.
    pasar();
    await prepararPagos();
    expect(eventos(PYME)).toHaveLength(1);
    expect(usado()).toBe(MONTO);
  });

  it("la pantalla ofrece Pagar en Payku con la URL https del cobro y solo nombre y monto del freelancer", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    const pantalla = await listarPagosPreparados(PYME);
    expect(pantalla).toMatchObject({ sinRevisar: 0, retencionActiva: false });
    expect(pantalla.pagos).toEqual([
      expect.objectContaining({ nombre: "Diego", montoClp: "$216.112", estado: "listo", urlPago: URL_PAGO, chargeId: "chg-1" }),
    ]);
    const json = JSON.stringify(pantalla);
    expect(json).not.toMatch(/CIFRADO|pagadorEmail|Mantenciones|secreto|KUA-|Honorarios|Desarrollador/);
  });

  it("sin mandato: bloqueado (pago bloqueado de la demo)", async () => {
    sembrarBase();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { dentroDeMandato: false } });
    expect(pago()!.motivosBloqueo).toEqual(["No tienes un mandato que cubra pagos a esta persona. Créalo en Mandatos."]);
    expect(eventos(PYME)[0]).toMatchObject({ accion: "pago.preparar", resultado: "bloqueado" });
    const pantalla = await listarPagosPreparados(PYME);
    expect(pantalla.pagos[0]!.urlPago).toBeUndefined();
  });

  it("mandato fuera de rango: bloqueado y sin reserva", async () => {
    sembrarBase();
    sembrarMandato({ maxPorOperacion: 100_000, maxTotal: 1_000_000 });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { dentroDeMandato: false } });
    expect(pago()!.motivosBloqueo).toEqual(["El cobro supera el máximo por pago que firmaste en el mandato."]);
    expect(usado()).toBe(0);
    expect(eventos(PYME)[0]!.motivo).toContain(";mandato_rechazo=supera_maximo_por_operacion");
  });

  it("mandato con el total casi agotado: bloqueado por el total", async () => {
    sembrarBase();
    sembrarMandato({ usadoTotal: 1_400_000 });
    await prepararPagos();
    expect(pago()!.motivosBloqueo).toEqual(["Con este cobro se pasaría del total que firmaste en el mandato."]);
  });

  it("mandato alterado en la base (firma no calza): bloqueado", async () => {
    sembrarBase();
    sembrarMandato({ maxPorOperacion: 100_000 });
    // Alguien sube el máximo directo en la base: la firma ya no calza.
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", { ...h.fs.leer(COLLECTIONS.mandates, "mdt-1")!, maxPorOperacion: 450_000 });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { dentroDeMandato: false } });
    expect(pago()!.motivosBloqueo).toEqual(["La firma del mandato no es válida: revócalo y firma uno nuevo."]);
    expect(eventos(PYME)[0]!.motivo).toContain(";firma_invalida");
  });

  it("mandato firmado por otro uid (copiado de otra pyme): bloqueado", async () => {
    sembrarBase();
    const base = {
      ...doc("mdt-1", OTRA, -2),
      operaciones: ["aceptar_cobro" as const],
      contraparteIds: [DIEGO],
      maxPorOperacion: 450_000,
      maxTotal: 1_500_000,
      usadoTotal: 0,
      vigenteHasta: "2026-12-31",
      proposito: "x",
      estado: "vigente" as const,
      textoLegible: "x",
    };
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", { ...base, ownerUid: PYME, firma: firmarMandatoDeSesion(OTRA, base, T0) });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { dentroDeMandato: false } });
  });

  it("mandato suspendido por retención: bloqueado", async () => {
    sembrarBase();
    sembrarMandato({ estado: "suspendido" });
    await prepararPagos();
    expect(pago()!.motivosBloqueo).toContain("El mandato no está vigente (está suspendido, revocado o expirado).");
  });

  it("retención activa: bloqueado (riesgo), auditado con retencion_activa y libera la reserva previa", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    expect(usado()).toBe(MONTO);
    h.fs.sembrar(COLLECTIONS.alerts, "al-1", {
      ...doc("al-1", PYME, 0),
      tipo: "compra_sospechosa",
      severidad: "alta",
      estado: "abierta",
      resumen: "Compra rara",
      retencion: { activa: true, desde: T0, alcance: ["mandatos"], mandatosSuspendidos: [] },
    });
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", puntajeRiesgo: 100, verificaciones: { riesgoOk: false } });
    expect(pago()!.motivosBloqueo).toContain("Tienes una retención activa: responde la alerta en Alertas antes de pagar.");
    expect(usado()).toBe(0);
    const evs = eventos(PYME);
    expect(evs.at(-1)).toMatchObject({ accion: "pago.preparar", resultado: "bloqueado" });
    expect(evs.at(-1)!.motivo).toContain(";retencion_activa");
    expect(cadenaOk(PYME)).toBe(true);
    const pantalla = await listarPagosPreparados(PYME);
    expect(pantalla.retencionActiva).toBe(true);
    expect(pantalla.pagos[0]!.urlPago).toBeUndefined();
  });

  it("boleta que no calza o servicios sin confirmar: bloqueado", async () => {
    sembrarBase({ cruce: "no_calza" });
    sembrarMandato();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { documentoCalza: false, serviciosConfirmados: true } });

    h.fs = crearFirestoreMemoria();
    sembrarBase({ confirmar: false });
    sembrarMandato();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { serviciosConfirmados: false, documentoCalza: true } });
  });

  it("sobre $300.000: segunda aprobación pendiente (sin helper de auth_time) y bloqueado", async () => {
    sembrarBase({ monto: 360_188 });
    sembrarMandato();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { segundaAprobacion: "pendiente", dentroDeMandato: true } });
    expect(usado()).toBe(0);
  });

  it("límite de una revisión cada 10 s", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    const r = await prepararPagos();
    expect(r).toMatchObject({ ok: false, mensaje: expect.stringContaining("Espera") });
  });

  it("cobros ya pagados o de otros orígenes no se preparan", async () => {
    sembrarBase();
    sembrarMandato();
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, estado: "pagado" });
    h.fs.sembrar(COLLECTIONS.charges, "chg-manual", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, id: "chg-manual", estado: "enviado", origen: { tipo: "manual", id: "agr-1" } });
    expect(await prepararPagos()).toEqual({ ok: true, mensaje: "No tienes cobros de tus prestadores esperando pago." });
    expect(h.fs.docs(COLLECTIONS.preparedPayments)).toEqual({});
  });
});

describe("máximo diario por destinatario (mover-plata-cl §3)", () => {
  /** Otro pago preparado de la pyme (de otro cobro) hacia `cobrador`. */
  function sembrarPagoPrevio(id: string, o: { monto: number; estado: PreparedPayment["estado"]; cobrador?: string; actualizadoEn?: number }) {
    h.fs.sembrar(COLLECTIONS.preparedPayments, id, {
      ...doc(id, PYME, -1),
      actualizadoEn: o.actualizadoEn ?? T0 - 3_600_000,
      chargeId: `chg-${id}`,
      cobradorId: o.cobrador ?? DIEGO,
      monto: o.monto,
      verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
      puntajeRiesgo: 0,
      motivosBloqueo: [],
      estado: o.estado,
    });
  }

  it("lo listo hacia la misma persona más este cobro sobre $2.000.000: bloqueado, sin reserva y auditado", async () => {
    sembrarBase();
    sembrarMandato();
    sembrarPagoPrevio("pp-a", { monto: 900_000, estado: "listo" });
    sembrarPagoPrevio("pp-b", { monto: 900_000, estado: "listo" });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { dentroDeMandato: true } });
    expect(pago()!.motivosBloqueo).toHaveLength(1);
    expect(pago()!.motivosBloqueo[0]).toMatch(/máximo diario de \$2\.000\.000/);
    expect(usado()).toBe(0);
    expect(eventos(PYME)[0]!.motivo).toContain(";tope_diario");
  });

  it("cuenta lo pagado hoy, pero no lo pagado ayer, lo bloqueado, lo cancelado ni otros destinatarios", async () => {
    sembrarBase();
    sembrarMandato();
    sembrarPagoPrevio("pp-ayer", { monto: 1_900_000, estado: "pagado_por_usuario", actualizadoEn: T0 - DIA });
    sembrarPagoPrevio("pp-bloq", { monto: 1_900_000, estado: "bloqueado" });
    sembrarPagoPrevio("pp-canc", { monto: 1_900_000, estado: "cancelado" });
    sembrarPagoPrevio("pp-otro", { monto: 1_900_000, estado: "listo", cobrador: "u-otro-freelancer" });
    sembrarPagoPrevio("pp-hoy", { monto: 2_000_000 - MONTO, estado: "pagado_por_usuario" });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "listo", motivosBloqueo: [] });

    // Un peso más pagado hoy y ya no pasa.
    sembrarPagoPrevio("pp-hoy", { monto: 2_000_000 - MONTO + 1, estado: "pagado_por_usuario" });
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado" });
    expect(usado()).toBe(0);
  });

  it("revisar de nuevo un pago listo no se cuenta a sí mismo", async () => {
    sembrarBase();
    sembrarMandato();
    sembrarPagoPrevio("pp-a", { monto: 2_000_000 - MONTO, estado: "listo" });
    await prepararPagos();
    expect(pago()!.estado).toBe("listo");
    pasar();
    await prepararPagos();
    expect(pago()!.estado).toBe("listo");
    expect(usado()).toBe(MONTO);
  });

  it("cuando el cobro queda pagado, el pago listo pasa a pagado_por_usuario, conserva la reserva y no se vuelve a preparar", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    expect(pago()!.estado).toBe("listo");
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, estado: "pagado", pagadoEn: Date.now() });
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "pagado_por_usuario", motivosBloqueo: [] });
    expect(usado()).toBe(MONTO);
    expect(eventos(PYME).map((e) => e.accion)).toEqual(["pago.preparar", "pago.pagado"]);
    expect(cadenaOk(PYME)).toBe(true);

    // Aunque el cobro vuelva a figurar por pagar, lo pagado queda fijo (no se sobrescribe ni deja de contar).
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, estado: "enviado" });
    pasar();
    await revisarPago(formulario("chg-1"));
    expect(pago()!.estado).toBe("pagado_por_usuario");
    expect(eventos(PYME)).toHaveLength(2);
  });

  it("un pago ilegible hacia esa persona hace fallar cerrado", async () => {
    sembrarBase();
    sembrarMandato();
    h.fs.sembrar(COLLECTIONS.preparedPayments, "pp-roto", { id: "pp-roto", ownerUid: PYME, cobradorId: DIEGO, monto: "mucho" });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado" });
    expect(pago()!.motivosBloqueo.join(" ")).toMatch(/cuánto llevas pagado hoy/);
  });

  it("si hay más pagos hacia esa persona de los que se pueden leer, falla cerrado", async () => {
    sembrarBase();
    sembrarMandato();
    for (let i = 0; i < 200; i++) sembrarPagoPrevio(`pp-x${i}`, { monto: 1, estado: "bloqueado" });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado" });
    expect(pago()!.motivosBloqueo.join(" ")).toMatch(/cuánto llevas pagado hoy/);
  });
});

describe("pyme ajena", () => {
  it("no ve ni prepara cobros de acuerdos de otra pyme; el intento se audita en su propia cadena", async () => {
    sembrarBase();
    sembrarMandato();
    h.sesion = { uid: OTRA, roles: ["pyme"] };
    expect(await prepararPagos()).toEqual({ ok: true, mensaje: "No tienes cobros de tus prestadores esperando pago." });
    await revisarPago(formulario("chg-1"));
    await revisarPago(formulario("no-existe"));
    await revisarPago(formulario("../charges/chg-1"));
    expect(h.fs.docs(COLLECTIONS.preparedPayments)).toEqual({});
    expect(usado()).toBe(0);
    const evs = eventos(OTRA);
    expect(evs.map((e) => [e.accion, e.resultado, e.motivo])).toEqual([
      ["pago.preparar", "rechazado", "cobro_no_encontrado"],
      ["pago.preparar", "rechazado", "cobro_no_encontrado"],
    ]);
    expect(eventos(PYME)).toHaveLength(0);
    expect(cadenaOk(OTRA)).toBe(true);
    expect((await listarPagosPreparados(OTRA)).pagos).toEqual([]);
    await expect(listarPagosPreparados(PYME)).rejects.toThrow("No autorizado");
  });

  it("un cobro cuyo dueño no es el freelancer del acuerdo no se prepara", async () => {
    sembrarBase();
    sembrarMandato();
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, ownerUid: "u-impostor" });
    await revisarPago(formulario("chg-1"));
    expect(pago()).toBeUndefined();
    expect(eventos(PYME).map((e) => e.resultado)).toEqual(["rechazado"]);
  });
});

describe("revocar y volver a revisar", () => {
  it("revocar el mandato bloquea el pago listo y quita el botón; revisar de nuevo explica por qué", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    expect((await listarPagosPreparados(PYME)).pagos[0]!.urlPago).toBe(URL_PAGO);
    h.sesion = { uid: PYME, roles: ["pyme"] };
    expect((await revocarMandato({ mandatoId: "mdt-1" })).estado).toBe("ok");
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { dentroDeMandato: false } });
    expect((await listarPagosPreparados(PYME)).pagos[0]!.urlPago).toBeUndefined();

    await revisarPago(formulario("chg-1"));
    expect(pago()!.motivosBloqueo).toContain("El mandato no está vigente (está suspendido, revocado o expirado).");
    expect(eventos(PYME).map((e) => e.accion)).toEqual(["pago.preparar", "mandato.revocar", "pago.preparar"]);
    expect(cadenaOk(PYME)).toBe(true);
  });

  it("si el cobro cambió después de preparar, la pantalla pide revisar de nuevo", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    vi.setSystemTime(T0 + 60_000);
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, actualizadoEn: Date.now() });
    const [p] = (await listarPagosPreparados(PYME)).pagos;
    expect(p!.urlPago).toBeUndefined();
    expect(p!.aviso).toBe("El cobro cambió desde la última revisión. Revísalo de nuevo.");
  });
});

describe("una boleta respalda un solo cobro", () => {
  const otroCobro = (id: string, extra: Datos = {}) => ({ ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, id, referencia: `KUA-${id.slice(-6).toUpperCase().padEnd(6, "X")}`, ...extra });

  it("dos cobros del mismo monto y una sola boleta: el segundo queda bloqueado", async () => {
    sembrarBase();
    sembrarMandato();
    await revisarPago(formulario("chg-1"));
    expect(pago()).toMatchObject({ estado: "listo", receiptId: "rcpt-1", receiptActualizadoEn: T0 - 5 * DIA });
    h.fs.sembrar(COLLECTIONS.charges, "chg-2", otroCobro("chg-2"));
    await revisarPago(formulario("chg-2"));
    const p2 = h.fs.leer(COLLECTIONS.preparedPayments, "pp-chg-2") as PreparedPayment;
    expect(p2).toMatchObject({ estado: "bloqueado", verificaciones: { documentoCalza: false } });
    expect(p2.receiptId).toBeUndefined();
    expect(p2.motivosBloqueo).toContain("Esta boleta ya respalda otro cobro.");
    expect(eventos(PYME).at(-1)!.motivo).toContain(";boleta_ocupada");
    // Volver a revisar el primero no lo bloquea (su propia boleta no cuenta como ocupada).
    await revisarPago(formulario("chg-1"));
    expect(pago()!.estado).toBe("listo");
    expect(usado()).toBe(MONTO);
  });

  it("un cobro ya conciliado del acuerdo consume la boleta del mismo monto (caso chg-diego-001 del seed)", async () => {
    sembrarBase();
    sembrarMandato();
    h.fs.sembrar(COLLECTIONS.charges, "chg-0", otroCobro("chg-0", { estado: "conciliado", creadoEn: T0 - 30 * DIA }));
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { documentoCalza: false } });
    expect(pago()!.motivosBloqueo).toContain("Esta boleta ya respalda otro cobro.");
    // Con una segunda boleta del mismo monto, el cobro nuevo sí calza.
    h.fs.sembrar(COLLECTIONS.receipts, "rcpt-2", { ...h.fs.leer(COLLECTIONS.receipts, "rcpt-1")!, id: "rcpt-2", folio: "124", fechaEmision: "2026-12-01" });
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "listo", receiptId: "rcpt-2" });
  });

  it("líquido o bruto lo decide la boleta (conRetencion), no el acuerdo", async () => {
    sembrarBase({ monto: 255_000 });
    sembrarMandato();
    // Boleta sin retención: se paga el bruto ($255.000) aunque el acuerdo diga que el cliente retiene.
    h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", { ...h.fs.leer(COLLECTIONS.receipts, "rcpt-1")!, conRetencion: false, retencion: 0, liquido: 255_000 });
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "listo", monto: 255_000 });

    h.fs = crearFirestoreMemoria();
    sembrarBase();
    sembrarMandato();
    h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", { ...h.fs.leer(COLLECTIONS.receipts, "rcpt-1")!, conRetencion: false });
    await prepararPagos();
    // El cobro por el líquido ya no calza con una boleta sin retención (se esperaría el bruto).
    expect(pago()).toMatchObject({ estado: "bloqueado", verificaciones: { documentoCalza: false } });
    expect(pago()!.motivosBloqueo).toContain("No hay una boleta de honorarios que calce con el monto del cobro.");
  });
});

describe("cobro anulado con un pago listo", () => {
  it("cancela el pago, libera la reserva y lo audita", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    expect(usado()).toBe(MONTO);
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, estado: "anulado" });
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "cancelado" });
    expect(usado()).toBe(0);
    const ev = eventos(PYME).at(-1)!;
    expect(ev).toMatchObject({ accion: "pago.cancelar", resultado: "ok", motivo: "estadoCobro=anulado;reservaLiberada=1", mandateId: "mdt-1" });
    expect(cadenaOk(PYME)).toBe(true);
    // Repetir no vuelve a cancelar ni a liberar.
    pasar();
    await prepararPagos();
    expect(eventos(PYME).filter((e) => e.accion === "pago.cancelar")).toHaveLength(1);
    expect(usado()).toBe(0);
  });
});

describe("PayOut en curso o hecho (ADR-0008): no se vuelve a preparar ni se cancela", () => {
  const sembrarPayout = (estado: string) =>
    h.fs.sembrar(COLLECTIONS.payouts, "pp-chg-1", {
      ...doc("pp-chg-1", PYME, 0),
      preparedPaymentId: "pp-chg-1",
      chargeId: "chg-1",
      cobradorId: DIEGO,
      payoutAccountId: "pa-1",
      monto: MONTO,
      estado,
      firmaHash: "a".repeat(64),
    });

  it.each(["reservado", "pending", "processing", "incierto", "success", "banking_error"])("payout %s: omitido, sin cancelar ni liberar", async (estado) => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "listo" });
    sembrarPayout(estado);
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, estado: "anulado" });
    const antes = eventos(PYME).length;
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "listo" });
    expect(usado()).toBe(MONTO);
    expect(eventos(PYME)).toHaveLength(antes);
  });

  it("payout en curso con el cobro aún por pagar: no se reescribe el pago", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    sembrarPayout("processing");
    const escrituras = h.fs.escriturasEn(COLLECTIONS.preparedPayments).length;
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", { ...h.fs.leer(COLLECTIONS.mandates, "mdt-1")!, estado: "revocado" });
    pasar();
    await prepararPagos();
    expect(h.fs.escriturasEn(COLLECTIONS.preparedPayments)).toHaveLength(escrituras);
    expect(pago()).toMatchObject({ estado: "listo" });
  });

  it("payout fallido: el flujo normal sigue (el cobro anulado cancela el pago)", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    sembrarPayout("fallido");
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, estado: "anulado" });
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "cancelado" });
    expect(usado()).toBe(0);
  });

  it("pago ya pagado_por_usuario con el cobro por pagar: omitido", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    h.fs.sembrar(COLLECTIONS.preparedPayments, "pp-chg-1", { ...pago()!, estado: "pagado_por_usuario" });
    const escrituras = h.fs.escriturasEn(COLLECTIONS.preparedPayments).length;
    pasar();
    await prepararPagos();
    expect(pago()).toMatchObject({ estado: "pagado_por_usuario" });
    expect(h.fs.escriturasEn(COLLECTIONS.preparedPayments)).toHaveLength(escrituras);
  });
});

describe("URL de pago", () => {
  afterEach(() => {
    delete process.env.K_SERVICE;
  });

  it("solo *.payku.cl; el host mock del seed solo fuera de la plataforma", async () => {
    sembrarBase();
    sembrarMandato();
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, url: "https://pagos.mock.kuadrai.test/c/KDR-DIE-1" });
    await revisarPago(formulario("chg-1"));
    expect(pago()!.estado).toBe("listo");
    expect((await listarPagosPreparados(PYME)).pagos[0]!.urlPago).toBe("https://pagos.mock.kuadrai.test/c/KDR-DIE-1");

    process.env.K_SERVICE = "web";
    expect((await listarPagosPreparados(PYME)).pagos[0]!.urlPago).toBeUndefined();
    await revisarPago(formulario("chg-1"));
    expect(pago()).toMatchObject({ estado: "bloqueado", motivosBloqueo: ["El cobro no tiene un link de pago seguro de Payku."] });

    delete process.env.K_SERVICE;
    h.fs.sembrar(COLLECTIONS.charges, "chg-1", { ...h.fs.leer(COLLECTIONS.charges, "chg-1")!, url: "https://payku.cl.phishing.example/c/1" });
    await revisarPago(formulario("chg-1"));
    expect(pago()!.motivosBloqueo).toEqual(["El cobro no tiene un link de pago seguro de Payku."]);
  });
});

describe("revalidación en pantalla", () => {
  it("si la boleta cambió, ya no calza o hay una alerta abierta, no muestra Pagar en Payku", async () => {
    sembrarBase();
    sembrarMandato();
    await prepararPagos();
    expect((await listarPagosPreparados(PYME)).pagos[0]!.urlPago).toBe(URL_PAGO);

    const boleta = h.fs.leer(COLLECTIONS.receipts, "rcpt-1")!;
    h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", { ...boleta, actualizadoEn: T0 });
    expect((await listarPagosPreparados(PYME)).pagos[0]).toMatchObject({ aviso: "La boleta cambió o ya no calza desde la última revisión. Revísalo de nuevo." });
    h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", { ...boleta, cruce: { estado: "no_calza", diferencias: [] } });
    expect((await listarPagosPreparados(PYME)).pagos[0]!.urlPago).toBeUndefined();
    h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", boleta);
    expect((await listarPagosPreparados(PYME)).pagos[0]!.urlPago).toBe(URL_PAGO);

    h.fs.sembrar(COLLECTIONS.alerts, "al-msg", {
      ...doc("al-msg", PYME, 0),
      tipo: "mensaje_sospechoso",
      severidad: "media",
      estado: "abierta",
      resumen: "Mensaje urgente",
      retencion: { activa: false, desde: T0, alcance: ["mandatos"], mandatosSuspendidos: [] },
    });
    const [p] = (await listarPagosPreparados(PYME)).pagos;
    expect(p!.urlPago).toBeUndefined();
    expect(p!.aviso).toBe("Tienes una alerta de riesgo sin responder: revísala antes de pagar.");
  });
});

describe("revisarPago valida la entrada (strict)", () => {
  it("rechaza campos extra o chargeId inválido sin escribir", async () => {
    sembrarBase();
    sembrarMandato();
    const f = formulario("chg-1");
    f.set("ownerUid", OTRA);
    await revisarPago(f);
    await revisarPago(formulario("chg 1"));
    expect(h.fs.commits.length).toBe(0);
    // Los campos internos de React ($ACTION_*) no cuentan como entrada.
    const g = formulario("chg-1");
    g.set("$ACTION_ID_abc", "");
    await revisarPago(g);
    expect(pago()!.estado).toBe("listo");
  });
});
