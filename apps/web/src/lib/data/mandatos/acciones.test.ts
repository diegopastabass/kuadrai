/**
 * Mandatos (T-10c) con Firestore en memoria y la auditoría REAL. Solo se
 * reemplazan la sesión, el Admin SDK, el pepper y `next/cache`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { COLLECTIONS, MandateSchema, type AuditEvent, type Mandate } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-rodrigo", roles: ["pyme"] } as { uid: string; roles: string[] } | null,
  refresh: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fmandatos" });
    return h.sesion;
  },
}));
vi.mock("@/lib/crypto/sealer", () => ({ pepperTokens: () => "pepper-tokens-de-prueba-para-mandatos-0123456789" }));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));

const { crearMandato, revocarMandato } = await import("./acciones");
const { listarMandatos } = await import("./consultas");
const { firmaMandatoValida } = await import("./firma");
const { ESTADO_INICIAL_MANDATO } = await import("./esquemas");

const PYME = "u-rodrigo";
const OTRA = "u-otra-pyme";
const FREELANCER = "u-diego";
const T0 = Date.parse("2026-12-05T15:00:00Z");

const entrada = (extra: Record<string, unknown> = {}) => ({
  contraparteUid: FREELANCER,
  maxPorOperacion: 300_000,
  maxTotal: 1_500_000,
  vigenteHasta: "2026-12-31",
  proposito: "el desarrollo del portal",
  ...extra,
});

function acuerdo(id: string, freelancer: string, cliente: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid: freelancer,
    creadoEn: T0 - 60 * 86_400_000,
    actualizadoEn: T0 - 60 * 86_400_000,
    freelancerUid: freelancer,
    clienteId: `cp-${cliente}`,
    clienteUid: cliente,
    servicio: "Desarrollo del portal",
    tarifa: { unidad: "dia", monto: 85_000 },
    periodo: { desde: "2026-10-01", hasta: "2027-01-31" },
    diasHabilesSolamente: true,
    permiteMedioDia: true,
    permiteHorasExtra: false,
    clienteRetiene: true,
    requiereBte: false,
    estado: "activo",
    origen: "manual",
    ...extra,
  };
}

function alertaActiva(id: string, owner: string, suspendidos: string[] = []): Datos {
  return {
    id,
    ownerUid: owner,
    creadoEn: T0 - 86_400_000,
    actualizadoEn: T0 - 86_400_000,
    tipo: "compra_sospechosa",
    severidad: "alta",
    estado: "abierta",
    resumen: "Compra fuera de lo habitual",
    retencion: { activa: true, desde: T0 - 86_400_000, alcance: ["mandatos", "pagos_preparados", "cobros_automaticos"], mandatosSuspendidos: suspendidos },
  };
}

const mandatosDe = (owner: string) => (Object.values(h.fs.docs(COLLECTIONS.mandates)) as Mandate[]).filter((m) => m.ownerUid === owner);
const eventos = (owner: string) => (Object.values(h.fs.docs(COLLECTIONS.audit)) as AuditEvent[]).filter((e) => e.ownerUid === owner).sort((a, b) => a.id.localeCompare(b.id));
/** Lotes con escrituras distintas del límite de frecuencia. */
const escrituras = () => h.fs.commits.filter((l) => l.some((w) => w.col !== COLLECTIONS.rateLimits)).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  h.fs = crearFirestoreMemoria();
  h.sesion = { uid: PYME, roles: ["pyme"] };
  h.refresh.mockClear();
  h.fs.sembrar(COLLECTIONS.agreements, "agr-1", acuerdo("agr-1", FREELANCER, PYME));
  h.fs.sembrar(COLLECTIONS.users, FREELANCER, { uid: FREELANCER, nombreVisible: "Diego · Desarrollador freelance", rutSealed: { secreto: true } });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sin sesión", () => {
  it("crear, revocar y listar exigen sesión y no escriben", async () => {
    h.sesion = null;
    await expect(crearMandato(ESTADO_INICIAL_MANDATO, entrada())).rejects.toThrow("NEXT_REDIRECT");
    await expect(revocarMandato({ mandatoId: "x" })).rejects.toThrow("NEXT_REDIRECT");
    await expect(listarMandatos(PYME)).rejects.toThrow("NEXT_REDIRECT");
    expect(escrituras()).toBe(0);
  });
});

describe("crearMandato", () => {
  it("crea un mandato vigente, legible, firmado (JWS) y auditado sin PII", async () => {
    const r = await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    expect(r.estado).toBe("ok");
    const [m] = mandatosDe(PYME);
    expect(MandateSchema.parse(m)).toMatchObject({
      estado: "vigente",
      operaciones: ["aceptar_cobro"],
      contraparteIds: [FREELANCER],
      maxPorOperacion: 300_000,
      maxTotal: 1_500_000,
      usadoTotal: 0,
      vigenteHasta: "2026-12-31",
    });
    expect(m!.textoLegible).toBe(
      "kuadrAI puede preparar pagos hasta $300.000 por pago ($1.500.000 en total) a Diego por el desarrollo del portal, hasta el 31/12/2026; tú confirmas cada pago.",
    );
    expect(m!.firma.split(".")).toHaveLength(3);
    expect(firmaMandatoValida(PYME, m!)).toBe(true);
    // Ligada al uid de la sesión y al contenido.
    expect(firmaMandatoValida(OTRA, { ...m!, ownerUid: OTRA })).toBe(false);
    expect(firmaMandatoValida(PYME, { ...m!, maxPorOperacion: 900_000 })).toBe(false);

    const evs = eventos(PYME);
    expect(evs.map((e) => [e.accion, e.resultado, e.mandateId])).toEqual([["mandato.crear", "ok", m!.id]]);
    expect(evs[0]!.motivo).toBe("operaciones=aceptar_cobro;contrapartes=1;estado=vigente");
    expect(JSON.stringify(evs)).not.toMatch(/Diego|portal|\$|300\.?000/);
    const cabeza = h.fs.leer(COLLECTIONS.auditHeads, PYME) as { hash: string; n: number };
    expect(verificarCadena(evs, { cabezaEsperada: cabeza.hash }).ok).toBe(true);
    expect(h.refresh).toHaveBeenCalled();
  });

  it("si el total viene igual al máximo por pago, el texto lo dice una sola vez", async () => {
    await crearMandato(ESTADO_INICIAL_MANDATO, entrada({ maxTotal: 300_000 }));
    expect(mandatosDe(PYME)[0]!.textoLegible).toMatch(/^kuadrAI puede preparar pagos hasta \$300\.000 a Diego por/);
  });

  it("rechaza contrapartes sin acuerdo activo con la sesión (pyme ajena) y no escribe", async () => {
    h.sesion = { uid: OTRA, roles: ["pyme"] };
    const r = await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    expect(r).toMatchObject({ estado: "error", porCampo: { contraparteUid: expect.any(String) } });
    h.sesion = { uid: PYME, roles: ["pyme"] };
    h.fs.sembrar(COLLECTIONS.agreements, "agr-1", acuerdo("agr-1", FREELANCER, PYME, { estado: "cancelado" }));
    expect((await crearMandato(ESTADO_INICIAL_MANDATO, entrada())).estado).toBe("error");
    expect(escrituras()).toBe(0);
  });

  it("valida montos, fechas y texto (Zod en el servidor)", async () => {
    for (const malo of [
      entrada({ maxPorOperacion: 300_001 }), // TODO(auth): tope de $300.000 mientras no haya segunda aprobación
      entrada({ maxPorOperacion: 1_000_001 }),
      entrada({ maxPorOperacion: 500_000, maxTotal: 400_000 }),
      entrada({ maxPorOperacion: 10.5 }),
      entrada({ vigenteHasta: "2026-12-04" }),
      entrada({ vigenteHasta: "2028-01-01" }),
      entrada({ vigenteHasta: "2026-02-30" }),
      entrada({ proposito: "x" }),
      entrada({ proposito: "texto con ‮ bidi" }),
      entrada({ contraparteUid: "../users/x" }),
      { ...entrada(), usadoTotal: 0 },
      { ...entrada(), estado: "vigente" },
    ]) {
      expect((await crearMandato(ESTADO_INICIAL_MANDATO, malo)).estado, JSON.stringify(malo)).toBe("error");
    }
    expect(escrituras()).toBe(0);
  });

  it("con retención activa: nace suspendido y se agrega a TODAS las alertas activas", async () => {
    h.fs.sembrar(COLLECTIONS.alerts, "al-1", alertaActiva("al-1", PYME, ["mdt-viejo"]));
    h.fs.sembrar(COLLECTIONS.alerts, "al-2", alertaActiva("al-2", PYME));
    h.fs.sembrar(COLLECTIONS.alerts, "al-otro", alertaActiva("al-otro", OTRA));
    const r = await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    expect(r).toMatchObject({ estado: "ok", mensaje: expect.stringContaining("en pausa") });
    const [m] = mandatosDe(PYME);
    expect(m!.estado).toBe("suspendido");
    expect((h.fs.leer(COLLECTIONS.alerts, "al-1") as { retencion: { mandatosSuspendidos: string[] } }).retencion.mandatosSuspendidos).toEqual(["mdt-viejo", m!.id]);
    expect((h.fs.leer(COLLECTIONS.alerts, "al-2") as { retencion: { mandatosSuspendidos: string[] } }).retencion.mandatosSuspendidos).toEqual([m!.id]);
    expect((h.fs.leer(COLLECTIONS.alerts, "al-otro") as { retencion: { mandatosSuspendidos: string[] } }).retencion.mandatosSuspendidos).toEqual([]);
    expect(eventos(PYME)[0]!.motivo).toBe("operaciones=aceptar_cobro;contrapartes=1;estado=suspendido;retencion_activa=1;alertas=2");
    // Todo en la misma transacción.
    const lote = h.fs.commits.find((l) => l.some((w) => w.col === COLLECTIONS.mandates))!;
    expect(lote.map((w) => w.col).sort()).toEqual([COLLECTIONS.alerts, COLLECTIONS.alerts, COLLECTIONS.audit, COLLECTIONS.auditHeads, COLLECTIONS.mandates, COLLECTIONS.rateLimits].sort());
  });

  it("con retención activa y una alerta llena (100 mandatos): rechaza y no escribe", async () => {
    h.fs.sembrar(COLLECTIONS.alerts, "al-1", alertaActiva("al-1", PYME, Array.from({ length: 100 }, (_, i) => `m${i}`)));
    const r = await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    expect(r.estado).toBe("error");
    expect(mandatosDe(PYME)).toHaveLength(0);
    expect(escrituras()).toBe(0);
  });

  it("con una alerta activa ilegible: falla cerrado", async () => {
    h.fs.sembrar(COLLECTIONS.alerts, "al-1", { ownerUid: PYME, retencion: { activa: true } });
    expect((await crearMandato(ESTADO_INICIAL_MANDATO, entrada())).estado).toBe("error");
    expect(escrituras()).toBe(0);
  });

  it("límite de 10 mandatos por hora", async () => {
    for (let i = 0; i < 10; i++) expect((await crearMandato(ESTADO_INICIAL_MANDATO, entrada())).estado).toBe("ok");
    const r = await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    expect(r).toMatchObject({ estado: "error", mensaje: expect.stringContaining("Espera") });
    expect(mandatosDe(PYME)).toHaveLength(10);
  });
});

describe("revocarMandato", () => {
  it("revoca, bloquea los pagos listos de ese mandato y audita en la misma transacción", async () => {
    await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    const [m] = mandatosDe(PYME);
    const pp = (id: string, estado: string, mandateId = m!.id): Datos => ({
      id,
      ownerUid: PYME,
      creadoEn: T0,
      actualizadoEn: T0,
      chargeId: `chg-${id}`,
      cobradorId: FREELANCER,
      monto: 200_000,
      mandateId,
      verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
      puntajeRiesgo: 0,
      motivosBloqueo: [],
      estado,
    });
    h.fs.sembrar(COLLECTIONS.preparedPayments, "pp-a", pp("pp-a", "listo"));
    h.fs.sembrar(COLLECTIONS.preparedPayments, "pp-b", pp("pp-b", "bloqueado"));
    h.fs.sembrar(COLLECTIONS.preparedPayments, "pp-c", pp("pp-c", "listo", "otro-mandato"));

    const r = await revocarMandato({ mandatoId: m!.id });
    expect(r).toMatchObject({ estado: "ok", mensaje: expect.stringContaining("1 pago preparado") });
    expect(h.fs.leer(COLLECTIONS.mandates, m!.id)!.estado).toBe("revocado");
    expect(h.fs.leer(COLLECTIONS.preparedPayments, "pp-a")).toMatchObject({
      estado: "bloqueado",
      verificaciones: { dentroDeMandato: false },
      motivosBloqueo: ["Revocaste el mandato que cubría este pago."],
    });
    expect(h.fs.leer(COLLECTIONS.preparedPayments, "pp-b")!.estado).toBe("bloqueado");
    expect(h.fs.leer(COLLECTIONS.preparedPayments, "pp-c")!.estado).toBe("listo");

    const evs = eventos(PYME);
    expect(evs.map((e) => e.accion)).toEqual(["mandato.crear", "mandato.revocar"]);
    expect(evs[1]!.motivo).toBe("estadoPrevio=vigente;pagosBloqueados=1");
    const cabeza = h.fs.leer(COLLECTIONS.auditHeads, PYME) as { hash: string; n: number };
    expect(verificarCadena(evs, { cabezaEsperada: cabeza.hash }).ok).toBe(true);

    expect((await revocarMandato({ mandatoId: m!.id })).estado).toBe("error");
  });

  it("T-44d/T-44e: solo un payout legible, propio y no fallido evita el bloqueo; ilegible o ajeno se bloquea", async () => {
    await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    const [m] = mandatosDe(PYME);
    const pp = (id: string): Datos => ({
      id,
      ownerUid: PYME,
      creadoEn: T0,
      actualizadoEn: T0,
      chargeId: `chg-${id}`,
      cobradorId: FREELANCER,
      monto: 2000,
      mandateId: m!.id,
      verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
      puntajeRiesgo: 0,
      motivosBloqueo: [],
      estado: "listo",
    });
    const payout = (id: string, estado: unknown, owner = PYME): Datos => ({ id, ownerUid: owner, estado, monto: 2000, chargeId: `chg-${id}` });
    for (const id of ["pp-enpago", "pp-ilegible", "pp-ajeno", "pp-ajeno-pend", "pp-fallido", "pp-sin"]) h.fs.sembrar(COLLECTIONS.preparedPayments, id, pp(id));
    h.fs.sembrar(COLLECTIONS.payouts, "pp-enpago", payout("pp-enpago", "pending"));
    h.fs.sembrar(COLLECTIONS.payouts, "pp-ilegible", payout("pp-ilegible", "???"));
    h.fs.sembrar(COLLECTIONS.payouts, "pp-ajeno", payout("pp-ajeno", "fallido", OTRA));
    h.fs.sembrar(COLLECTIONS.payouts, "pp-ajeno-pend", payout("pp-ajeno-pend", "pending", OTRA));
    h.fs.sembrar(COLLECTIONS.payouts, "pp-fallido", payout("pp-fallido", "fallido"));

    const r = await revocarMandato({ mandatoId: m!.id });
    expect(r).toEqual({
      estado: "ok",
      mensaje: "Mandato revocado. Bloqueamos 5 pagos preparados bajo este mandato. Ojo: 1 pago ya se está pagando con wallet y revocar no lo detiene. Revisa su estado en Pagos.",
    });
    expect(h.fs.leer(COLLECTIONS.preparedPayments, "pp-enpago")!.estado).toBe("listo");
    for (const id of ["pp-ilegible", "pp-ajeno", "pp-ajeno-pend", "pp-fallido", "pp-sin"]) expect(h.fs.leer(COLLECTIONS.preparedPayments, id)!.estado, id).toBe("bloqueado");
    expect(eventos(PYME).at(-1)!.motivo).toBe("estadoPrevio=vigente;pagosBloqueados=5;pagosEnPagoWallet=1");
  });

  it("T-44d: con un solo pago en wallet el aviso va en singular", async () => {
    await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    const [m] = mandatosDe(PYME);
    h.fs.sembrar(COLLECTIONS.preparedPayments, "pp-1", {
      id: "pp-1",
      ownerUid: PYME,
      creadoEn: T0,
      actualizadoEn: T0,
      chargeId: "chg-1",
      cobradorId: FREELANCER,
      monto: 2000,
      mandateId: m!.id,
      verificaciones: { serviciosConfirmados: true, documentoCalza: true, riesgoOk: true, dentroDeMandato: true, segundaAprobacion: "no_requerida" },
      puntajeRiesgo: 0,
      motivosBloqueo: [],
      estado: "listo",
    });
    h.fs.sembrar(COLLECTIONS.payouts, "pp-1", { id: "pp-1", ownerUid: PYME, estado: "incierto" });
    expect(await revocarMandato({ mandatoId: m!.id })).toEqual({
      estado: "ok",
      mensaje: "Mandato revocado. kuadrAI ya no puede preparar pagos con él. Ojo: 1 pago ya se está pagando con wallet y revocar no lo detiene. Revisa su estado en Pagos.",
    });
  });

  it("límite de 30 revocaciones por hora (también cuentan los intentos fallidos)", async () => {
    for (let i = 0; i < 30; i++) expect((await revocarMandato({ mandatoId: `no-existe-${i}` })).estado).toBe("error");
    const r = await revocarMandato({ mandatoId: "no-existe" });
    expect(r).toMatchObject({ estado: "error", mensaje: expect.stringContaining("Espera") });
    expect(eventos(PYME)).toHaveLength(0);
  });

  it("una pyme ajena no puede revocar (mismo mensaje que si no existe) y no escribe", async () => {
    await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    const [m] = mandatosDe(PYME);
    const antes = escrituras();
    h.sesion = { uid: OTRA, roles: ["pyme"] };
    const ajeno = await revocarMandato({ mandatoId: m!.id });
    const inexistente = await revocarMandato({ mandatoId: "no-existe" });
    expect(ajeno).toEqual(inexistente);
    expect(ajeno.estado).toBe("error");
    expect(h.fs.leer(COLLECTIONS.mandates, m!.id)!.estado).toBe("vigente");
    expect(escrituras()).toBe(antes);
  });
});

describe("listarMandatos", () => {
  it("solo los del dueño, con la firma verificada", async () => {
    await crearMandato(ESTADO_INICIAL_MANDATO, entrada());
    const [m] = mandatosDe(PYME);
    h.fs.sembrar(COLLECTIONS.mandates, "alterado", { ...m!, id: "alterado", maxTotal: 9_000_000 });
    h.fs.sembrar(COLLECTIONS.mandates, "ajeno", { ...m!, id: "ajeno", ownerUid: OTRA });
    const lista = await listarMandatos(PYME);
    expect(lista.map((v) => [v.mandato.id, v.firmaValida]).sort()).toEqual([
      ["alterado", false],
      [m!.id, true],
    ].sort());
    await expect(listarMandatos(OTRA)).rejects.toThrow("No autorizado");
  });
});
