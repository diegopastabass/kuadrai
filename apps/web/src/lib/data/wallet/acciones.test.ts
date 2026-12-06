/**
 * "Pagar con wallet" (T-44c, ADR-0008) con Firestore en memoria y, REALES: la
 * auditoría, el sellador y los peppers del emulador, el registro de la cuenta de
 * cobro, la preparación de pagos (T-10c), la máquina de estados de payouts y el
 * mock de PayOut de Payku. Solo se reemplazan la sesión, el Admin SDK, el
 * proveedor (para contar llamadas o hacerlo fallar) y `next/cache`.
 * Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { blindIndexRut, verificarCadena } from "@kuadrai/crypto";
import { crearAlmacenPayoutMock, ErrorPayout, MockPayoutAdapter, PayoutIncierto, type PayoutProvider } from "@kuadrai/integrations/payku";
import { calcularDv, COLLECTIONS, type AuditEvent, type PayoutAccount, type PreparedPayment } from "@kuadrai/shared";
import { loginReciente } from "@/lib/auth/politica";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

type SesionPrueba = { uid: string; roles: string[]; authTimeS?: number };

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: null as SesionPrueba | null,
  refresh: vi.fn(),
  proveedor: null as PayoutProvider | null,
}));
vi.mock("@/lib/firebase/admin", () => ({
  firestoreAdmin: () => h.fs.db,
  appAdmin: () => ({}),
  authAdmin: () => ({ getUser: async (uid: string) => ({ uid, email: "rodrigo@demo.kuadrai.test" }) }),
}));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fpagos" });
    return h.sesion;
  },
  reautenticacionReciente: (s: SesionPrueba, ahora: number = Date.now()) => loginReciente(s.authTimeS, ahora),
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));
vi.mock("@/lib/data/payouts/proveedor", () => ({
  obtenerProveedorPayout: () => {
    if (!h.proveedor) throw new Error("sin proveedor");
    return h.proveedor;
  },
}));

const { prepararPagoWallet, confirmarPagoWallet, reconsultarPagoWallet } = await import("./acciones");
const { vistaPagoWallet, esperaCuentaNuevaMs, ESPERA_CUENTA_NUEVA_MS, emailSinteticoPayku, inicioDiaSantiagoMs } = await import("./servidor");
const { derivarClaveWallet, destinoHash, emitirFirmaWallet, hashFirma } = await import("./firma");
const { MENSAJES_WALLET } = await import("./tipos");
const { prepararPagos } = await import("@/lib/data/pagos/acciones");
const { listarPagosPreparados } = await import("@/lib/data/pagos/consultas");
const { registrarCuentaCobro, revocarCuentaCobro } = await import("@/lib/data/cuenta-cobro/acciones");
const { ESTADO_INICIAL_CUENTA_COBRO } = await import("@/lib/data/cuenta-cobro/esquemas");
const { firmarMandatoDeSesion } = await import("@/lib/data/mandatos/firma");
const { pepperBlindIndex, pepperTokens } = await import("@/lib/crypto/sealer");
const { buscarDatosSensibles, llamadasDeConsola } = await import("@/test/datos-sensibles");

const PYME = "u-rodrigo";
const OTRA = "u-otra-pyme";
const DIEGO = "u-diego";
const PP = "pp-chg-1";
const T0 = Date.parse("2026-12-05T15:00:00Z");
const DIA = 86_400_000;
const URL_PAGO = "https://des.payku.cl/checkout/abc123";
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_DIEGO = rut(15432987);
const RUT_OTRO = rut(17654321);
const NUMERO = "009876543217";
const NUMERO_2 = "55512340001";
const NOMBRE_TITULAR = "Diego Andrés Morales";

const doc = (id: string, owner: string, dias = -10) => ({ id, ownerUid: owner, creadoEn: T0 + dias * DIA, actualizadoEn: T0 + dias * DIA });
const sesionReciente = (uid: string): SesionPrueba => ({ uid, roles: ["pyme"], authTimeS: Math.floor(Date.now() / 1000) - 30 });

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  vi.stubEnv("KUADRAI_WALLET_ESPERA_CUENTA_MS", "");
  vi.stubEnv("KUADRAI_ORIGEN_APP", "https://app.kuadrai.test");
}

function sembrarBase(monto: number) {
  h.fs.sembrar(COLLECTIONS.users, DIEGO, { uid: DIEGO, nombreVisible: "Diego · Desarrollador freelance" });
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
  ["2026-11-24", "2026-11-25", "2026-11-26"].forEach((fecha, i) =>
    h.fs.sembrar(COLLECTIONS.services, `svc-${i}`, { ...doc(`svc-${i}`, DIEGO, -12), agreementId: "agr-1", fecha, cantidad: 1, estado: "confirmado", confirmationId: "conf-1" }),
  );
  h.fs.sembrar(COLLECTIONS.confirmations, "conf-1", {
    ...doc("conf-1", DIEGO, -9),
    agreementId: "agr-1",
    entryIds: ["svc-0", "svc-1", "svc-2"],
    tokenHash: "a".repeat(64),
    expiraEn: T0,
    usadoEn: T0 - 8 * DIA,
    decision: "confirmado",
    entryIdsConfirmados: ["svc-0", "svc-1", "svc-2"],
  });
  h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", {
    ...doc("rcpt-1", DIEGO, -5),
    tipo: "BHE",
    folio: "123",
    fechaEmision: "2026-11-30",
    agreementId: "agr-1",
    periodo: { desde: "2026-11-24", hasta: "2026-11-26" },
    bruto: 255_000,
    retencion: Math.max(0, 255_000 - monto),
    liquido: monto,
    tasaBp: 1525,
    conRetencion: true,
    origen: "mock",
    emisorRutIndex: blindIndexRut(RUT_DIEGO, pepperBlindIndex()),
    cruce: { estado: "calza", diferencias: [] },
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
  });
  const mandato = {
    ...doc("mdt-1", PYME, -2),
    operaciones: ["aceptar_cobro" as const],
    contraparteIds: [DIEGO],
    maxPorOperacion: 450_000,
    maxTotal: 1_500_000,
    usadoTotal: 0,
    vigenteHasta: "2026-12-31",
    proposito: "el portal",
    estado: "vigente" as const,
    textoLegible: "kuadrAI puede preparar pagos hasta $450.000 a Diego por el portal, hasta el 31/12/2026; tú confirmas cada pago.",
  };
  h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", { ...mandato, firma: firmarMandatoDeSesion(PYME, mandato, T0 - 2 * DIA) });
}

async function registrarCuentaDiego(extra: Record<string, string> = {}) {
  h.sesion = sesionReciente(DIEGO);
  const r = await registrarCuentaCobro(ESTADO_INICIAL_CUENTA_COBRO, {
    bancoCodigo: "0001",
    tipoCuenta: "2",
    numeroCuenta: NUMERO,
    titularNombre: NOMBRE_TITULAR,
    titularRut: RUT_DIEGO,
    ...extra,
  });
  expect(r.estado).toBe("ok");
  return cuentaActiva();
}

const cuentaActiva = () => (Object.values(h.fs.docs(COLLECTIONS.payoutAccounts)) as PayoutAccount[]).find((c) => c.estado === "activa" && c.ownerUid === DIEGO)!;
const parchar = (col: string, id: string, cambios: Datos) => h.fs.sembrar(col, id, { ...h.fs.leer(col, id)!, ...cambios });
const pago = () => h.fs.leer(COLLECTIONS.preparedPayments, PP) as PreparedPayment;
const payout = () => h.fs.leer(COLLECTIONS.payouts, PP);
const eventos = (owner = PYME) => (Object.values(h.fs.docs(COLLECTIONS.audit)) as AuditEvent[]).filter((e) => e.ownerUid === owner).sort((a, b) => a.id.localeCompare(b.id));
const deWallet = (owner = PYME) => eventos(owner).filter((e) => e.accion.startsWith("wallet."));
const cadenaOk = (owner = PYME) => verificarCadena(eventos(owner), { cabezaEsperada: (h.fs.leer(COLLECTIONS.auditHeads, owner) as { hash: string }).hash }).ok;

function proveedorMock() {
  const p = new MockPayoutAdapter(crearAlmacenPayoutMock());
  vi.spyOn(p, "crearPayout");
  h.proveedor = p;
  return p;
}

function proveedorQueFalla(error: unknown) {
  const crearPayout = vi.fn(async (): Promise<never> => {
    throw error;
  });
  h.proveedor = { nombre: "payku", crearPayout, consultarPayout: vi.fn() } as unknown as PayoutProvider;
  return crearPayout;
}

/** Escenario listo para pagar: pp listo, cuenta de Diego activa hace 2 días y su boleta con el mismo RUT. */
async function escenario(o: { monto?: number; activadaHaceMs?: number } = {}) {
  sembrarBase(o.monto ?? 2000);
  const cuenta = await registrarCuentaDiego();
  parchar(COLLECTIONS.payoutAccounts, cuenta.id, { activadaEn: T0 - (o.activadaHaceMs ?? 2 * DIA) });
  h.sesion = sesionReciente(PYME);
  await prepararPagos();
  vi.setSystemTime(Date.now() + 11_000);
  h.sesion = sesionReciente(PYME);
  return cuentaActiva();
}

async function preparar() {
  const r = await prepararPagoWallet(PP);
  if (!r.ok) throw new Error(`preparar falló: ${r.codigo}`);
  return r.resumen;
}

let logs: ReturnType<typeof vi.spyOn>[] = [];
beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.setSystemTime(T0);
  entornoEmulador();
  h.fs = crearFirestoreMemoria();
  h.sesion = null;
  h.refresh.mockClear();
  proveedorMock();
  logs = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Nada sensible en la auditoría, en los logs ni en las respuestas. */
function sinDatosSensibles(extra: unknown[] = [], firmas: string[] = []) {
  const textos = [
    JSON.stringify(Object.values(h.fs.docs(COLLECTIONS.audit)).map((e) => ({ ...e, hash: undefined, prevHash: undefined }))),
    JSON.stringify(logs.flatMap((l) => l.mock.calls)),
    ...extra.map((x) => JSON.stringify(x)),
  ];
  const [cuerpoRut] = RUT_DIEGO.split("-");
  for (const t of textos) {
    for (const dato of [NUMERO, NUMERO.replace(/^0+/, ""), cuerpoRut!, "Morales", "Andrés", "rodrigo@", ...firmas]) expect(t).not.toContain(dato);
  }
}

// ======================================================================= Preparar

describe("prepararPagoWallet", () => {
  it("sin sesión redirige; sin reautenticación pide volver a iniciar sesión y no escribe", async () => {
    await escenario();
    const commits = h.fs.commits.length;
    h.sesion = null;
    await expect(prepararPagoWallet(PP)).rejects.toThrow("NEXT_REDIRECT");
    h.sesion = { uid: PYME, roles: ["pyme"], authTimeS: Math.floor(Date.now() / 1000) - 6 * 60 };
    expect(await prepararPagoWallet(PP)).toEqual({ ok: false, codigo: "requiere_reautenticacion", mensaje: MENSAJES_WALLET.requiere_reautenticacion });
    h.sesion = { uid: PYME, roles: ["pyme"] };
    expect((await prepararPagoWallet(PP)) as { codigo: string }).toMatchObject({ codigo: "requiere_reautenticacion" });
    expect(h.fs.commits.length).toBe(commits);
  });

  it("arma el resumen con banco ••• últimos 4, emite una firma de 5 minutos y audita sin tocar el pago", async () => {
    await escenario();
    const antes = pago();
    const r = await prepararPagoWallet(PP);
    expect(r).toEqual({
      ok: true,
      resumen: {
        preparedPaymentId: PP,
        monto: 2000,
        cobradorNombre: "Diego",
        bancoNombre: "Banco de Chile",
        ultimos4: "3217",
        tipoEtiqueta: "Cuenta vista",
        cuentaNueva: true, // sin ningún payout exitoso previo a esta cuenta
        firma: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/),
        expiraEn: Date.now() + 5 * 60_000,
      },
    });
    expect(pago()).toEqual(antes);
    expect(payout()).toBeUndefined();
    expect(deWallet().map((e) => [e.accion, e.resultado, e.motivo])).toEqual([["wallet.preparar", "ok", "cuentaNueva=1"]]);
    sinDatosSensibles([r]);
    expect(cadenaOk()).toBe(true);
  });

  it("id inválido o pago de otra pyme: pago_no_disponible sin oráculo", async () => {
    await escenario();
    expect(await prepararPagoWallet("pp/../x")).toMatchObject({ ok: false, codigo: "pago_no_disponible" });
    h.sesion = sesionReciente(OTRA);
    expect(await prepararPagoWallet(PP)).toEqual({ ok: false, codigo: "pago_no_disponible", mensaje: MENSAJES_WALLET.pago_no_disponible });
    expect(deWallet(OTRA).map((e) => e.motivo)).toEqual(["pp_no_encontrado"]);
  });
});

// ======================================================================= Sección C

describe("verificaciones (sección C): cada una rechaza con su código y se audita", () => {
  const casos: Array<[string, () => void | Promise<void>, string, string]> = [
    ["pago no listo", () => parchar(COLLECTIONS.preparedPayments, PP, { estado: "bloqueado" }), "pago_no_disponible", "pp_estado_bloqueado"],
    ["cobro cambió después de preparar", () => parchar(COLLECTIONS.charges, "chg-1", { actualizadoEn: T0 + 60_000 }), "pago_no_disponible", "cobro_cambio"],
    ["cobro ya pagado", () => parchar(COLLECTIONS.charges, "chg-1", { estado: "pagado" }), "pago_no_disponible", "cobro_no_disponible"],
    ["mandato revocado", () => parchar(COLLECTIONS.mandates, "mdt-1", { estado: "revocado" }), "pago_no_disponible", "mandato_no_valido"],
    ["mandato con firma alterada", () => parchar(COLLECTIONS.mandates, "mdt-1", { maxPorOperacion: 400_000 }), "pago_no_disponible", "mandato_no_valido"],
    ["mandato vencido", () => parchar(COLLECTIONS.mandates, "mdt-1", { vigenteHasta: "2026-12-01" }), "pago_no_disponible", "mandato_no_valido"],
    ["boleta modificada", () => parchar(COLLECTIONS.receipts, "rcpt-1", { actualizadoEn: T0 }), "pago_no_disponible", "boleta_no_calza"],
    ["boleta que ya no calza", () => parchar(COLLECTIONS.receipts, "rcpt-1", { cruce: { estado: "no_calza", diferencias: [] } }), "pago_no_disponible", "boleta_no_calza"],
    [
      "retención activa",
      () => h.fs.sembrar(COLLECTIONS.alerts, "cs-1", { ...doc("cs-1", PYME, 0), estado: "no_reconocida", retencion: { activa: true } }),
      "pago_no_disponible",
      "retencion_activa",
    ],
    ["alerta abierta", () => h.fs.sembrar(COLLECTIONS.alerts, "cs-2", { ...doc("cs-2", PYME, 0), estado: "abierta" }), "pago_no_disponible", "alerta_abierta"],
    [
      "segunda aprobación pendiente",
      () => parchar(COLLECTIONS.preparedPayments, PP, { verificaciones: { ...pago().verificaciones, segundaAprobacion: "pendiente" } }),
      "requiere_segunda_aprobacion",
      "segunda_aprobacion_pendiente",
    ],
    ["sin cuenta de cobro", () => parchar(COLLECTIONS.payoutAccounts, cuentaActiva().id, { estado: "revocada" }), "sin_cuenta_cobro", "sin_cuenta_cobro"],
    [
      "titular distinto del emisor",
      () => parchar(COLLECTIONS.receipts, "rcpt-1", { emisorRutIndex: blindIndexRut(RUT_OTRO, pepperBlindIndex()) }),
      "titular_no_coincide",
      "titular_distinto",
    ],
    [
      "boleta sin emisorRutIndex (falla cerrado)",
      () => {
        const r = h.fs.leer(COLLECTIONS.receipts, "rcpt-1")!;
        delete r.emisorRutIndex;
        h.fs.sembrar(COLLECTIONS.receipts, "rcpt-1", r);
      },
      "titular_no_coincide",
      "boleta_sin_emisor",
    ],
    [
      "reserva del número de cuenta de otro uid (mula)",
      () => parchar(COLLECTIONS.payoutAccountIndex, cuentaActiva().cuentaIndex, { ownerUid: "u-mula" }),
      "error",
      "mula_reserva_otro_uid",
    ],
    [
      "sin reserva del número de cuenta (falla cerrado)",
      () => {
        const c = cuentaActiva();
        h.fs.db.collection(COLLECTIONS.payoutAccountIndex).doc(c.cuentaIndex).delete();
      },
      "error",
      "mula_sin_reserva",
    ],
    [
      "misma cuenta activa en otro uid (mula)",
      () => h.fs.sembrar(COLLECTIONS.payoutAccounts, "pa-mula", { id: "pa-mula", ownerUid: "u-mula", cuentaIndex: cuentaActiva().cuentaIndex, estado: "activa" }),
      "error",
      "mula_cuenta_compartida",
    ],
    [
      "tope diario por pyme",
      () => h.fs.sembrar(COLLECTIONS.payouts, "pp-otro", { ...doc("pp-otro", PYME, 0), estado: "pending", monto: 999_000 }),
      "tope_diario",
      "tope_diario",
    ],
    ["cuenta activada hace menos de 24 h", () => parchar(COLLECTIONS.payoutAccounts, cuentaActiva().id, { activadaEn: T0 - 3_600_000 }), "cuenta_en_espera", "cuenta_en_espera"],
    [
      "cuenta sin activadaEn (anterior a T-44c)",
      () => {
        const c = h.fs.leer(COLLECTIONS.payoutAccounts, cuentaActiva().id)!;
        delete c.activadaEn;
        h.fs.sembrar(COLLECTIONS.payoutAccounts, c.id as string, c);
      },
      "cuenta_en_espera",
      "cuenta_en_espera",
    ],
  ];

  it.each(casos)("%s → %s", async (_n, romper, codigo, motivo) => {
    await escenario();
    await romper();
    const r = await prepararPagoWallet(PP);
    expect(r).toMatchObject({ ok: false, codigo });
    expect(deWallet().at(-1)).toMatchObject({ accion: "wallet.preparar", resultado: "rechazado", motivo });
    expect(payout()).toBeUndefined();
    sinDatosSensibles([r]);
  });

  it("el tope diario no cuenta payouts fallidos ni de otro día; sí falla cerrado con lecturas ilegibles", async () => {
    await escenario();
    h.fs.sembrar(COLLECTIONS.payouts, "pp-a", { ...doc("pp-a", PYME, 0), estado: "fallido", monto: 999_000 });
    h.fs.sembrar(COLLECTIONS.payouts, "pp-b", { ...doc("pp-b", PYME, -1), estado: "success", monto: 999_000 });
    expect((await prepararPagoWallet(PP)).ok).toBe(true);
    h.fs.sembrar(COLLECTIONS.payouts, "pp-c", { ...doc("pp-c", PYME, 0), estado: "pending", monto: "mucho" });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_diario" });
    expect(deWallet().at(-1)!.motivo).toBe("tope_diario_sin_lectura");
  });

  it("tope por operación: más de $300.000 se rechaza aunque la segunda aprobación esté dada", async () => {
    await escenario({ monto: 350_000 });
    // El evaluador lo deja bloqueado (segunda aprobación pendiente): se fuerza el caso "aprobada".
    parchar(COLLECTIONS.preparedPayments, PP, { estado: "listo", motivosBloqueo: [], verificaciones: { ...pago().verificaciones, dentroDeMandato: true, segundaAprobacion: "aprobada" }, mandateId: "mdt-1", receiptId: "rcpt-1", receiptActualizadoEn: h.fs.leer(COLLECTIONS.receipts, "rcpt-1")!.actualizadoEn });
    const m = h.fs.leer(COLLECTIONS.mandates, "mdt-1")!;
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", { ...m, usadoTotal: 350_000 });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_operacion" });
    expect(deWallet().at(-1)!.motivo).toBe("tope_operacion");
  });

  it("primer payout a una cuenta sin success previo: máximo $100.000; con un success previo, pasa", async () => {
    await escenario({ monto: 216_112, activadaHaceMs: 10 * DIA });
    const r = await prepararPagoWallet(PP);
    expect(r).toEqual({ ok: false, codigo: "tope_operacion", mensaje: "Es el primer pago a esta cuenta: por seguridad, el máximo es $100.000." });
    expect(deWallet().at(-1)!.motivo).toBe("tope_primer_payout");

    h.fs.sembrar(COLLECTIONS.payouts, "pp-viejo", { ...doc("pp-viejo", PYME, -20), estado: "success", monto: 1000, payoutAccountId: cuentaActiva().id });
    const ok = await prepararPagoWallet(PP);
    expect(ok).toMatchObject({ ok: true, resumen: { monto: 216_112, cuentaNueva: false } });
  });

  it("enfriamiento configurable SOLO en el emulador (KUADRAI_WALLET_ESPERA_CUENTA_MS)", async () => {
    await escenario({ activadaHaceMs: 60_000 });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "cuenta_en_espera" });
    vi.stubEnv("KUADRAI_WALLET_ESPERA_CUENTA_MS", "0");
    expect((await prepararPagoWallet(PP)).ok).toBe(true);

    // En la plataforma la variable se ignora (y nunca supera las 24 h).
    expect(esperaCuentaNuevaMs({ KUADRAI_WALLET_ESPERA_CUENTA_MS: "0", K_SERVICE: "web", GCLOUD_PROJECT: "kuadrai" })).toBe(ESPERA_CUENTA_NUEVA_MS);
    expect(esperaCuentaNuevaMs({ KUADRAI_WALLET_ESPERA_CUENTA_MS: "0", NODE_ENV: "production", GCLOUD_PROJECT: "kuadrai" })).toBe(ESPERA_CUENTA_NUEVA_MS);
    expect(esperaCuentaNuevaMs({ KUADRAI_WALLET_ESPERA_CUENTA_MS: "999999999", FIREBASE_AUTH_EMULATOR_HOST: "x", GCLOUD_PROJECT: "demo-kuadrai", NODE_ENV: "test" })).toBe(
      ESPERA_CUENTA_NUEVA_MS,
    );
    expect(esperaCuentaNuevaMs({ KUADRAI_WALLET_ESPERA_CUENTA_MS: "-1", FIREBASE_AUTH_EMULATOR_HOST: "x", GCLOUD_PROJECT: "demo-kuadrai" })).toBe(ESPERA_CUENTA_NUEVA_MS);
  });
});

// ======================================================================= Confirmar

describe("confirmarPagoWallet", () => {
  it("camino feliz: reserva, POST con la cuenta descifrada, pending (nunca pagado) y auditoría solo con códigos", async () => {
    const cuenta = await escenario();
    const resumen = await preparar();
    const mock = h.proveedor as MockPayoutAdapter;
    const r = await confirmarPagoWallet(resumen.firma);
    expect(r).toEqual({ ok: true, payoutId: PP, estado: "pending", mensaje: expect.any(String) });

    expect(payout()).toMatchObject({
      id: PP,
      ownerUid: PYME,
      preparedPaymentId: PP,
      chargeId: "chg-1",
      cobradorId: DIEGO,
      payoutAccountId: cuenta.id,
      monto: 2000,
      estado: "pending",
      identificadorPayout: "mockpo_pp-chg-1",
      provider: "mock",
      firmaHash: hashFirma(resumen.firma),
    });
    // El pago preparado sigue "listo" (no se marca pagado) y el cobro sigue por pagar.
    expect(pago().estado).toBe("listo");
    expect(h.fs.leer(COLLECTIONS.charges, "chg-1")!.estado).toBe("enviado");

    // Una sola llamada a Payku, con order = ppId, la cuenta descifrada justo antes y url_notify firmada.
    expect(mock.crearPayout).toHaveBeenCalledTimes(1);
    const entrada = vi.mocked(mock.crearPayout).mock.calls[0]![0];
    // T-44d (S3): correo sintético estable por uid, nunca el de Auth.
    expect(entrada).toMatchObject({ order: PP, monto: 2000, email: emailSinteticoPayku(PYME, pepperTokens()) });
    expect(entrada.email).toMatch(/^pyme-[0-9a-f]{16}@demo\.kuadrai\.test$/);
    expect(entrada.email).not.toContain("rodrigo");
    expect(emailSinteticoPayku(PYME, pepperTokens())).not.toBe(emailSinteticoPayku(OTRA, pepperTokens()));
    expect({ ...entrada.cuenta }).toEqual({ accountbank_name: NOMBRE_TITULAR, accountbank_rut: RUT_DIEGO.replace("-", ""), accountbank_sbif: "0001", accountbank_type: "2", accountbank_num: NUMERO });
    // T-44d (S1): la entrada y su cuenta siguen redactadas al serializarlas o loguearlas.
    const { inspect } = await import("node:util");
    const [cuerpoRut] = RUT_DIEGO.split("-");
    for (const texto of [JSON.stringify(entrada), inspect(entrada, { depth: 5 }), JSON.stringify(entrada.cuenta), inspect(entrada.cuenta), JSON.stringify({ entrada })]) {
      for (const dato of [NUMERO, NUMERO.replace(/^0+/, ""), cuerpoRut!, "Morales"]) expect(texto).not.toContain(dato);
    }
    expect(entrada.urlNotify).toMatch(/^https:\/\/app\.kuadrai\.test\/api\/payku\/payout\?t=[0-9a-f]{64}$/);

    // jti consumido.
    const jtis = Object.values(h.fs.docs(COLLECTIONS.idempotency));
    expect(jtis).toEqual([expect.objectContaining({ ownerUid: PYME, tipo: "wallet-jti", preparedPaymentId: PP })]);

    expect(deWallet().map((e) => [e.accion, e.resultado, e.motivo])).toEqual([
      ["wallet.preparar", "ok", "cuentaNueva=1"],
      ["wallet.firmar", "ok", "payout=reservado;cuentaNueva=1"],
      ["wallet.enviar", "ok", "estado=enviando;proveedor=mock;notify=1"],
      ["wallet.enviar", "ok", "resultado=pending"],
    ]);
    expect(eventos().some((e) => e.accion === "payout.estado" && e.motivo?.startsWith("de=reservado;a=pending"))).toBe(true);
    sinDatosSensibles([r, payout()], [resumen.firma, resumen.firma.split(".")[2]!]);
    // T-48: buscador genérico (RUT, correos, teléfonos, JWS, Bearer…) sobre auditoría, logs y respuestas.
    expect(
      buscarDatosSensibles([Object.values(h.fs.docs(COLLECTIONS.audit)), llamadasDeConsola(logs), r, payout(), await vistaPagoWallet(PP)], {
        literales: [NUMERO, NOMBRE_TITULAR, RUT_DIEGO, resumen.firma],
      }),
    ).toEqual([]);
    expect(cadenaOk()).toBe(true);
    expect(h.refresh).toHaveBeenCalled();
  });

  it("urlPago y el botón de wallet se ocultan mientras hay un payout; la reconsulta trae el success y deja todo pagado", async () => {
    await escenario();
    const antes = await listarPagosPreparados(PYME);
    expect(antes.pagos[0]).toMatchObject({ urlPago: URL_PAGO, puedePagarConWallet: true });
    expect(antes.pagos[0]!.estadoWallet).toBeUndefined();

    await confirmarPagoWallet((await preparar()).firma);
    const durante = await listarPagosPreparados(PYME);
    expect(durante.pagos[0]!.urlPago).toBeUndefined();
    expect(durante.pagos[0]!.puedePagarConWallet).toBeUndefined();
    expect(durante.pagos[0]).toMatchObject({ estadoWallet: "pending", aviso: expect.stringMatching(/wallet/) });
    expect(await vistaPagoWallet(PP)).toMatchObject({ payoutId: PP, preparedPaymentId: PP, monto: 2000, estado: "pending", bancoNombre: "Banco de Chile", ultimos4: "3217" });

    const r = await reconsultarPagoWallet(PP);
    expect(r).toMatchObject({ ok: true, vista: { estado: "success" } });
    expect(pago().estado).toBe("pagado_por_usuario");
    expect(h.fs.leer(COLLECTIONS.charges, "chg-1")).toMatchObject({ estado: "pagado", ultimoMotivo: "pagado_por_payout" });

    // Ajeno o inexistente: no_encontrado. Ya final: no vuelve a consultar.
    h.sesion = sesionReciente(OTRA);
    expect(await reconsultarPagoWallet(PP)).toMatchObject({ ok: false, codigo: "no_encontrado" });
    expect(await vistaPagoWallet(PP)).toBeNull();
    h.sesion = sesionReciente(PYME);
    expect(await reconsultarPagoWallet("no-existe")).toMatchObject({ ok: false, codigo: "no_encontrado" });
  });

  it("reconsultar respeta el enfriamiento existente (en_espera)", async () => {
    await escenario({ monto: 4000 }); // mock: processing en la primera consulta
    await confirmarPagoWallet((await preparar()).firma);
    expect(await reconsultarPagoWallet(PP)).toMatchObject({ ok: true, vista: { estado: "processing" } });
    expect(await reconsultarPagoWallet(PP)).toMatchObject({ ok: false, codigo: "en_espera" });
    vi.setSystemTime(Date.now() + 6_000);
    expect(await reconsultarPagoWallet(PP)).toMatchObject({ ok: true, vista: { estado: "success" } });
  });

  it("sin reautenticación al confirmar: no reserva ni llama a Payku", async () => {
    await escenario();
    const { firma } = await preparar();
    h.sesion = { uid: PYME, roles: ["pyme"], authTimeS: Math.floor(Date.now() / 1000) - 6 * 60 };
    expect(await confirmarPagoWallet(firma)).toMatchObject({ ok: false, codigo: "requiere_reautenticacion" });
    expect(payout()).toBeUndefined();
    expect((h.proveedor as MockPayoutAdapter).crearPayout).not.toHaveBeenCalled();
  });

  it("firma vencida, alterada, de otro uid, basura o reusada → firma_vencida; nunca llega a Payku dos veces", async () => {
    await escenario();
    const { firma } = await preparar();
    const mock = h.proveedor as MockPayoutAdapter;

    // Alterada (otro monto en el payload).
    const [cab, carga, mac] = firma.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(carga, "base64url").toString()) as Record<string, unknown>;
    const alterada = `${cab}.${Buffer.from(JSON.stringify({ ...claims, monto: 1000 })).toString("base64url")}.${mac}`;
    expect(await confirmarPagoWallet(alterada)).toMatchObject({ ok: false, codigo: "firma_vencida" });
    expect(await confirmarPagoWallet("basura")).toMatchObject({ ok: false, codigo: "firma_vencida" });

    // De otro uid (con su propia reautenticación).
    h.sesion = sesionReciente(OTRA);
    expect(await confirmarPagoWallet(firma)).toMatchObject({ ok: false, codigo: "firma_vencida" });

    // Vencida.
    h.sesion = sesionReciente(PYME);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    h.sesion = sesionReciente(PYME);
    expect(await confirmarPagoWallet(firma)).toMatchObject({ ok: false, codigo: "firma_vencida" });
    expect(payout()).toBeUndefined();
    expect(mock.crearPayout).not.toHaveBeenCalled();
    expect(deWallet().filter((e) => e.accion === "wallet.firmar").map((e) => e.motivo)).toEqual(["firma_firma", "firma_formato", "firma_vencida"]);
    expect(deWallet(OTRA).map((e) => e.motivo)).toEqual(["firma_uid"]);

    // Reusada: la primera confirmación pasa y la segunda (misma firma) se rechaza por el jti.
    const nueva = await preparar();
    expect((await confirmarPagoWallet(nueva.firma)).ok).toBe(true);
    expect(await confirmarPagoWallet(nueva.firma)).toEqual({ ok: false, codigo: "firma_vencida", mensaje: MENSAJES_WALLET.firma_vencida });
    expect(deWallet().filter((e) => e.accion === "wallet.firmar").at(-1)!.motivo).toBe("firma_reusada");
    expect(mock.crearPayout).toHaveBeenCalledTimes(1);
    sinDatosSensibles([], [firma, nueva.firma]);
  });

  it("monto firmado distinto del pago (firma válida forjada con la clave): rechazo y jti consumido", async () => {
    const cuenta = await escenario();
    const { firma } = emitirFirmaWallet(
      derivarClaveWallet(pepperTokens()),
      { uid: PYME, ppId: PP, monto: 3000, destinoHash: destinoHash(cuenta.id, cuenta.cuentaIndex, cuenta.titularRutIndex) },
      Date.now(),
    );
    expect(await confirmarPagoWallet(firma)).toEqual({ ok: false, codigo: "pago_no_disponible", mensaje: "El monto cambió desde que revisaste el pago. Revísalo de nuevo." });
    expect(payout()).toBeUndefined();
    expect(Object.keys(h.fs.docs(COLLECTIONS.idempotency))).toHaveLength(1);
    expect(deWallet().at(-1)!.motivo).toBe("monto_distinto");
  });

  it("la verificación C también corre al confirmar: una alerta abierta entre preparar y confirmar lo rechaza", async () => {
    await escenario();
    const { firma } = await preparar();
    h.fs.sembrar(COLLECTIONS.alerts, "cs-x", { ...doc("cs-x", PYME, 0), estado: "abierta" });
    expect(await confirmarPagoWallet(firma)).toMatchObject({ ok: false, codigo: "pago_no_disponible" });
    expect(payout()).toBeUndefined();
    expect(deWallet().at(-1)).toMatchObject({ accion: "wallet.firmar", resultado: "rechazado", motivo: "alerta_abierta" });
  });

  it("cambio de cuenta entre preparar y confirmar → cuenta_cambio: el pago vuelve a requerir aprobación y libera la reserva", async () => {
    await escenario();
    const { firma } = await preparar();
    expect(h.fs.leer(COLLECTIONS.mandates, "mdt-1")!.usadoTotal).toBe(2000);
    await registrarCuentaDiego({ numeroCuenta: NUMERO_2, bancoCodigo: "0037" });
    h.sesion = sesionReciente(PYME);

    expect(await confirmarPagoWallet(firma)).toEqual({ ok: false, codigo: "cuenta_cambio", mensaje: MENSAJES_WALLET.cuenta_cambio });
    expect(payout()).toBeUndefined();
    expect(pago()).toMatchObject({ estado: "bloqueado", motivosBloqueo: ["La cuenta de destino cambió: revisa y aprueba el pago de nuevo."] });
    expect(h.fs.leer(COLLECTIONS.mandates, "mdt-1")!.usadoTotal).toBe(0);
    expect(deWallet().at(-1)).toMatchObject({ accion: "wallet.firmar", resultado: "rechazado", motivo: "cuenta_cambio;pp=listo->bloqueado;reservaLiberada=1", mandateId: "mdt-1" });
    expect((h.proveedor as MockPayoutAdapter).crearPayout).not.toHaveBeenCalled();
    expect(cadenaOk()).toBe(true);
  });

  it("dos confirmaciones simultáneas (dos firmas del mismo pago): solo una crea el payout y llama a Payku", async () => {
    await escenario();
    const a = await preparar();
    const b = await preparar();
    const [ra, rb] = await Promise.all([confirmarPagoWallet(a.firma), confirmarPagoWallet(b.firma)]);
    const resultados = [ra, rb];
    expect(resultados.filter((r) => r.ok)).toHaveLength(1);
    expect(resultados.filter((r) => !r.ok)).toEqual([{ ok: false, codigo: "en_curso", mensaje: MENSAJES_WALLET.en_curso }]);
    expect(Object.keys(h.fs.docs(COLLECTIONS.payouts))).toEqual([PP]);
    expect((h.proveedor as MockPayoutAdapter).crearPayout).toHaveBeenCalledTimes(1);
    // Una tercera, con otra firma, ve el payout y responde en_curso sin llamar a Payku.
    const c = await prepararPagoWallet(PP);
    expect(c).toMatchObject({ ok: false, codigo: "en_curso" });
  });

  it("la misma firma enviada dos veces a la vez: una pasa, la otra en_curso", async () => {
    await escenario();
    const { firma } = await preparar();
    const rs = await Promise.all([confirmarPagoWallet(firma), confirmarPagoWallet(firma)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.find((r) => !r.ok)).toMatchObject({ codigo: "en_curso" });
    expect((h.proveedor as MockPayoutAdapter).crearPayout).toHaveBeenCalledTimes(1);
  });

  it("rechazo de Payku → fallido: el pago sigue listo, vuelve el link y no se reintenta por wallet", async () => {
    await escenario();
    const crear = proveedorQueFalla(new ErrorPayout("rechazado_por_proveedor"));
    const r = await confirmarPagoWallet((await preparar()).firma);
    expect(r).toMatchObject({ ok: true, payoutId: PP, estado: "fallido" });
    expect(crear).toHaveBeenCalledTimes(1);
    expect(payout()).toMatchObject({ estado: "fallido" });
    expect(pago().estado).toBe("listo");
    expect(deWallet().at(-1)).toMatchObject({ accion: "wallet.enviar", resultado: "rechazado", motivo: "resultado=fallido;codigo=rechazado_por_proveedor" });

    const pantalla = await listarPagosPreparados(PYME);
    expect(pantalla.pagos[0]).toMatchObject({ urlPago: URL_PAGO, estadoWallet: "fallido" });
    expect(pantalla.pagos[0]!.puedePagarConWallet).toBeUndefined();
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "pago_no_disponible" });
    expect(crear).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["PayoutIncierto (timeout)", new PayoutIncierto()],
    ["error desconocido", new TypeError("fetch failed")],
    ["order duplicada", new ErrorPayout("duplicado")],
  ])("%s → incierto, sin reintento y con urlPago oculto", async (_n, error) => {
    await escenario();
    const crear = proveedorQueFalla(error);
    const r = await confirmarPagoWallet((await preparar()).firma);
    expect(r).toMatchObject({ ok: true, estado: "incierto" });
    expect(crear).toHaveBeenCalledTimes(1);
    expect(payout()).toMatchObject({ estado: "incierto" });
    expect(deWallet().at(-1)).toMatchObject({ accion: "wallet.enviar", resultado: "error", motivo: expect.stringMatching(/^resultado=incierto;codigo=/) });
    const pantalla = await listarPagosPreparados(PYME);
    expect(pantalla.pagos[0]!.urlPago).toBeUndefined();
    expect(pantalla.pagos[0]!.estadoWallet).toBe("incierto");
    sinDatosSensibles([r]);
  });

  it("si falla algo antes del POST (p. ej. el proveedor no está configurado), queda fallido sin llamar a Payku", async () => {
    await escenario();
    h.proveedor = null;
    const r = await confirmarPagoWallet((await preparar()).firma);
    expect(r).toMatchObject({ ok: true, estado: "fallido" });
    expect(payout()).toMatchObject({ estado: "fallido" });
    expect(deWallet().at(-1)!.motivo).toBe("resultado=fallido;codigo=preparacion");
  });

  it("banking_error del sandbox (monto 1500): pending al crear y bloqueado al reconsultar", async () => {
    await escenario({ monto: 1500 });
    expect(await confirmarPagoWallet((await preparar()).firma)).toMatchObject({ ok: true, estado: "pending" });
    expect(await reconsultarPagoWallet(PP)).toMatchObject({ ok: true, vista: { estado: "banking_error" } });
    expect(pago().estado).toBe("bloqueado");
  });

  it("sin cuenta activa revocada antes de confirmar → sin_cuenta_cobro", async () => {
    await escenario();
    const { firma } = await preparar();
    h.sesion = sesionReciente(DIEGO);
    await revocarCuentaCobro({ cuentaId: cuentaActiva().id });
    h.sesion = sesionReciente(PYME);
    expect(await confirmarPagoWallet(firma)).toMatchObject({ ok: false, codigo: "sin_cuenta_cobro" });
    expect(payout()).toBeUndefined();
  });
});

// ======================================================================= T-44d

describe("T-44d: entradas, rate limit de firmas inválidas y pagos con payout ajeno", () => {
  it("(S2) las firmas inválidas consumen el cupo walletConfirmar antes de auditar; sobre el límite no auditan y frenan también la válida", async () => {
    await escenario();
    const { firma } = await preparar();
    for (let i = 0; i < 10; i++) expect(await confirmarPagoWallet(`a.b.${i}`)).toMatchObject({ ok: false, codigo: "firma_vencida" });
    expect(h.fs.leer(COLLECTIONS.rateLimits, PYME)!.walletConfirmar).toMatchObject({ n: 10 });
    const auditadas = deWallet().filter((e) => e.accion === "wallet.firmar").length;
    expect(auditadas).toBe(10);

    const r = await confirmarPagoWallet("a.b.c");
    expect(r).toMatchObject({ ok: false, codigo: "error", mensaje: expect.stringMatching(/minuto|segundo|espera/i) });
    expect(deWallet().filter((e) => e.accion === "wallet.firmar")).toHaveLength(auditadas);
    // La firma válida comparte el cupo: tampoco pasa (y no llega a Payku).
    expect(await confirmarPagoWallet(firma)).toMatchObject({ ok: false, codigo: "error" });
    expect((h.proveedor as MockPayoutAdapter).crearPayout).not.toHaveBeenCalled();
    expect(cadenaOk()).toBe(true);
  });

  it("(S4) entradas que no calzan con Zod: exigen sesión y responden sin oráculo; la firma igual se audita como formato", async () => {
    await escenario();
    h.sesion = null;
    await expect(prepararPagoWallet(42 as unknown as string)).rejects.toThrow("NEXT_REDIRECT");
    await expect(confirmarPagoWallet({ firma: "x" } as unknown as string)).rejects.toThrow("NEXT_REDIRECT");
    await expect(reconsultarPagoWallet(["pp"] as unknown as string)).rejects.toThrow("NEXT_REDIRECT");
    h.sesion = sesionReciente(PYME);

    expect(await prepararPagoWallet(42 as unknown as string)).toEqual({ ok: false, codigo: "pago_no_disponible", mensaje: MENSAJES_WALLET.pago_no_disponible });
    expect(await prepararPagoWallet("x".repeat(51))).toMatchObject({ ok: false, codigo: "pago_no_disponible" });
    expect(await reconsultarPagoWallet(["pp"] as unknown as string)).toMatchObject({ ok: false, codigo: "no_encontrado" });
    expect(await reconsultarPagoWallet("pp/../x")).toMatchObject({ ok: false, codigo: "no_encontrado" });
    for (const malo of [{ firma: "x" }, `${"a".repeat(2048)}.b.c`, "a.b", "a.b.c.d", "a.b.c\n"]) {
      expect(await confirmarPagoWallet(malo as unknown as string)).toEqual({ ok: false, codigo: "firma_vencida", mensaje: MENSAJES_WALLET.firma_vencida });
    }
    expect(deWallet().filter((e) => e.accion === "wallet.firmar").map((e) => e.motivo)).toEqual(Array(5).fill("firma_formato"));
    expect(payout()).toBeUndefined();
  });

  it("(L4) un payouts/{ppId} con otro ownerUid bloquea el link y la wallet sin mostrar su estado", async () => {
    await escenario();
    h.fs.sembrar(COLLECTIONS.payouts, PP, { ...doc(PP, OTRA, 0), estado: "fallido", monto: 2000 });
    const pantalla = await listarPagosPreparados(PYME);
    expect(pantalla.pagos[0]!.urlPago).toBeUndefined();
    expect(pantalla.pagos[0]!.puedePagarConWallet).toBeUndefined();
    expect(pantalla.pagos[0]!.estadoWallet).toBeUndefined();
    expect(pantalla.pagos[0]!.aviso).toMatch(/no está disponible/);
  });
});

// ======================================================================= T-48: bordes de montos, topes y fechas

describe("T-48: bordes exactos de los topes y del día de Santiago", () => {
  /** Payout de la misma pyme, creado en `creadoEn`, en `estado` y por `monto` (sin pasar por el esquema). */
  const sembrarPayout = (id: string, estado: string, monto: unknown, creadoEn: unknown = Date.now()) =>
    h.fs.sembrar(COLLECTIONS.payouts, id, { id, ownerUid: PYME, creadoEn, actualizadoEn: creadoEn, estado, monto, payoutAccountId: "pa-otra" });

  it("tope diario: $1.000.000 exactos pasan, $1.000.001 no; incierto y reservado cuentan, fallido no", async () => {
    await escenario(); // pago de $2.000
    sembrarPayout("pp-inc", "incierto", 500_000);
    sembrarPayout("pp-res", "reservado", 497_000);
    sembrarPayout("pp-fal", "fallido", 999_000);
    sembrarPayout("pp-proc", "processing", 1_000);
    // 500.000 + 497.000 + 1.000 + 2.000 = 1.000.000: justo en el tope.
    expect((await prepararPagoWallet(PP)).ok).toBe(true);
    sembrarPayout("pp-uno", "pending", 1);
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_diario" });
    expect(deWallet().at(-1)!.motivo).toBe("tope_diario");
  });

  it.each<[string, unknown, unknown]>([
    ["monto negativo", -999_000, undefined],
    ["monto cero", 0, undefined],
    ["monto decimal", 1.5, undefined],
    ["monto como texto numérico", "1", undefined],
    ["monto Infinity", Number.POSITIVE_INFINITY, undefined],
    ["creadoEn Infinity", 1, Number.POSITIVE_INFINITY],
    ["creadoEn decimal de hoy", 1, Date.parse("2026-12-05T15:00:00Z") + 0.5],
  ])("tope diario: un payout con %s no resta ni rompe: falla cerrado como ilegible", async (_n, monto, creadoEn) => {
    await escenario();
    sembrarPayout("pp-casi", "incierto", 999_000);
    sembrarPayout("pp-raro", "pending", monto, creadoEn ?? Date.now());
    // Un monto negativo "devolvería" cupo: 999.000 − 999.000 + 2.000 pasaría el tope.
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_diario" });
    expect(deWallet().at(-1)!.motivo).toBe("tope_diario_sin_lectura");
  });

  it("tope diario en el cambio de día de Santiago (verano, UTC−3): 23:59:59.999 es ayer, 00:00 es hoy", async () => {
    await escenario();
    // 2026-12-06 00:00:00 en Santiago (horario de verano) = 03:00:00Z.
    const medianoche = Date.parse("2026-12-06T03:00:00.000Z");
    vi.setSystemTime(medianoche + 60_000);
    h.sesion = sesionReciente(PYME);
    sembrarPayout("pp-ayer", "success", 999_000, medianoche - 1);
    // Con la fecha en UTC (2026-12-06 para los dos) este payout contaría y lo rechazaría.
    expect((await prepararPagoWallet(PP)).ok).toBe(true);
    sembrarPayout("pp-hoy", "pending", 999_000, medianoche);
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_diario" });
  });

  it("tope diario en invierno (UTC−4): 2026-07-01 00:00 Santiago = 04:00Z", async () => {
    // Mismo cálculo con el otro desfase: lo que cuenta es la fecha civil de Santiago.
    const { hoySantiago } = await import("@/lib/data/finanzas-abiertas/vigencia");
    expect(hoySantiago(new Date(Date.parse("2026-07-01T03:59:59.999Z")))).toBe("2026-06-30");
    expect(hoySantiago(new Date(Date.parse("2026-07-01T04:00:00.000Z")))).toBe("2026-07-01");
    // Día del cambio de hora (primer domingo de septiembre de 2026: 00:00 → 01:00).
    expect(hoySantiago(new Date(Date.parse("2026-09-06T03:59:59.999Z")))).toBe("2026-09-05");
    expect(hoySantiago(new Date(Date.parse("2026-09-06T04:00:00.000Z")))).toBe("2026-09-06");
  });

  it("T-49: una pyme con 250 payouts viejos ya no queda bloqueada (solo se leen los de hoy)", async () => {
    await escenario();
    for (let i = 0; i < 250; i++) sembrarPayout(`pp-viejo-${i}`, "success", 999_000, T0 - (i + 1) * DIA);
    expect((await prepararPagoWallet(PP)).ok).toBe(true);
  });

  it("T-49: un payout de hoy cuenta, aunque haya cientos de días anteriores", async () => {
    await escenario();
    for (let i = 0; i < 250; i++) sembrarPayout(`pp-viejo-${i}`, "success", 999_000, T0 - (i + 1) * DIA);
    sembrarPayout("pp-hoy", "pending", 999_000, T0 - 60_000);
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_diario" });
    expect(deWallet().at(-1)!.motivo).toBe("tope_diario");
  });

  it("T-49: si los payouts de HOY llegan al límite de lectura, sigue fallando cerrado", async () => {
    await escenario();
    for (let i = 0; i < 200; i++) sembrarPayout(`pp-hoy-${i}`, "fallido", 1, T0 - i * 1000);
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_diario" });
    expect(deWallet().at(-1)!.motivo).toBe("tope_diario_sin_lectura");
  });

  it("T-49: un creadoEn NaN, texto o anterior a hoy queda fuera del rango y no cuenta", async () => {
    await escenario();
    sembrarPayout("pp-nan", "pending", 999_000, Number.NaN);
    sembrarPayout("pp-texto", "pending", 999_000, "2026-12-05");
    sembrarPayout("pp-1970", "pending", 999_000, 1.5);
    expect((await prepararPagoWallet(PP)).ok).toBe(true);
  });

  it("T-49: borde de medianoche Santiago con la consulta por rango (invierno, UTC−4)", async () => {
    await escenario();
    // 2026-07-01 00:00:00 en Santiago (horario de invierno) = 04:00:00Z.
    const medianoche = Date.parse("2026-07-01T04:00:00.000Z");
    vi.setSystemTime(medianoche + 60_000);
    h.sesion = sesionReciente(PYME);
    parchar(COLLECTIONS.payoutAccounts, cuentaActiva().id, { activadaEn: medianoche - 2 * DIA });
    sembrarPayout("pp-ayer", "success", 999_000, medianoche - 1);
    expect((await prepararPagoWallet(PP)).ok).toBe(true);
    sembrarPayout("pp-hoy", "pending", 999_000, medianoche);
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_diario" });
  });

  it.each<[string, string, string]>([
    ["verano (UTC−3)", "2026-12-06T15:00:00.000Z", "2026-12-06T03:00:00.000Z"],
    ["invierno (UTC−4)", "2026-07-01T12:00:00.000Z", "2026-07-01T04:00:00.000Z"],
    ["justo a medianoche", "2026-12-06T03:00:00.000Z", "2026-12-06T03:00:00.000Z"],
    ["1 ms antes de medianoche", "2026-12-06T02:59:59.999Z", "2026-12-05T03:00:00.000Z"],
    // Primer domingo de septiembre de 2026: 00:00 → 01:00 (la medianoche no existe; el día parte 01:00 −03 = 04:00Z).
    ["día del cambio a verano", "2026-09-06T15:00:00.000Z", "2026-09-06T04:00:00.000Z"],
    // Primer domingo de abril de 2026: 00:00 → 23:00 del sábado (el sábado dura 25 h; el domingo parte 00:00 −04 = 04:00Z).
    ["día del cambio a invierno", "2026-04-05T15:00:00.000Z", "2026-04-05T04:00:00.000Z"],
  ])("inicioDiaSantiagoMs en %s", (_n, ahora, inicio) => {
    expect(new Date(inicioDiaSantiagoMs(Date.parse(ahora))).toISOString()).toBe(inicio);
  });

  it("cuenta nueva: activadaEn exactamente hace 24 h pasa; 1 ms menos o en el futuro, espera", async () => {
    const cuenta = await escenario();
    parchar(COLLECTIONS.payoutAccounts, cuenta.id, { activadaEn: Date.now() - ESPERA_CUENTA_NUEVA_MS + 1 });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "cuenta_en_espera" });
    parchar(COLLECTIONS.payoutAccounts, cuenta.id, { activadaEn: Date.now() + 60_000 });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "cuenta_en_espera" });
    parchar(COLLECTIONS.payoutAccounts, cuenta.id, { activadaEn: Date.now() - ESPERA_CUENTA_NUEVA_MS });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: true, resumen: { cuentaNueva: true } });
  });

  it.each([
    [100_000, true],
    [100_001, false],
  ])("primer payout a la cuenta: $%i → %s", async (monto, pasa) => {
    await escenario({ monto, activadaHaceMs: 10 * DIA });
    const r = await prepararPagoWallet(PP);
    if (pasa) expect(r).toMatchObject({ ok: true, resumen: { monto, cuentaNueva: true } });
    else expect(r).toMatchObject({ ok: false, codigo: "tope_operacion", mensaje: "Es el primer pago a esta cuenta: por seguridad, el máximo es $100.000." });
  });

  it("tope por operación: $300.000 exactos pasan (con un success previo); $300.001 no, ni con segunda aprobación", async () => {
    await escenario({ monto: 300_000, activadaHaceMs: 10 * DIA });
    h.fs.sembrar(COLLECTIONS.payouts, "pp-viejo", { ...doc("pp-viejo", PYME, -20), estado: "success", monto: 1000, payoutAccountId: cuentaActiva().id });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: true, resumen: { monto: 300_000 } });

    // 300.001: el evaluador pide segunda aprobación; se fuerza "aprobada" para llegar al tope.
    for (const [col, id, cambios] of [
      [COLLECTIONS.charges, "chg-1", { monto: 300_001 }],
      [COLLECTIONS.receipts, "rcpt-1", { liquido: 300_001, retencion: 0, bruto: 300_001 }],
    ] as const) parchar(col, id, cambios);
    parchar(COLLECTIONS.preparedPayments, PP, {
      monto: 300_001,
      verificaciones: { ...pago().verificaciones, segundaAprobacion: "aprobada" },
      receiptActualizadoEn: h.fs.leer(COLLECTIONS.receipts, "rcpt-1")!.actualizadoEn,
      actualizadoEn: Date.now(),
    });
    parchar(COLLECTIONS.mandates, "mdt-1", { usadoTotal: 300_001 });
    expect(await prepararPagoWallet(PP)).toMatchObject({ ok: false, codigo: "tope_operacion" });
    expect(deWallet().at(-1)!.motivo).toBe("tope_operacion");
  });
});

describe("T-48: concurrencia con el webhook, la revocación y las reconsultas", () => {
  /** Proveedor mock cuyo POST ejecuta `durante` justo después de que Payku acepta y antes de volver. */
  function proveedorConEfecto(durante: (identificador: string) => Promise<unknown>) {
    const p = new MockPayoutAdapter(crearAlmacenPayoutMock());
    const original = p.crearPayout.bind(p);
    vi.spyOn(p, "crearPayout").mockImplementation(async (entrada) => {
      const creado = await original(entrada);
      await durante(creado.identificadorPayout);
      return creado;
    });
    vi.spyOn(p, "consultarPayout");
    h.proveedor = p;
    return p;
  }

  it("webhook que llega ANTES de que el payout pase a pending: manda la reconsulta y la escritura tardía de pending no lo pisa", async () => {
    await escenario(); // $2.000: el mock lo aprueba en la primera consulta
    const { procesarNotificacionPayout } = await import("@/lib/data/payouts/estados");
    const p = proveedorConEfecto(async (id) => {
      expect(payout()!.estado).toBe("reservado");
      const r = await procesarNotificacionPayout(PP, id, { proveedor: h.proveedor! });
      expect(r).toMatchObject({ tipo: "procesado", resultado: { resultado: "aplicado", desde: "reservado", estado: "success" } });
    });
    const resumen = await preparar();
    const r = await confirmarPagoWallet(resumen.firma);
    // La respuesta refleja lo que dijo Payku, no un "pending" inventado.
    expect(r).toMatchObject({ ok: true, payoutId: PP, estado: "success" });
    expect(payout()).toMatchObject({ estado: "success", identificadorPayout: "mockpo_pp-chg-1" });
    expect(pago().estado).toBe("pagado_por_usuario");
    expect(h.fs.leer(COLLECTIONS.charges, "chg-1")!.estado).toBe("pagado");
    expect(p.crearPayout).toHaveBeenCalledTimes(1);
    // El intento tardío de pending queda auditado como transición inválida, sin efectos.
    expect(eventos().some((e) => e.accion === "payout.estado" && e.resultado === "rechazado" && e.motivo?.startsWith("transicion_invalida;de=success;a=pending"))).toBe(true);
    // Ninguna alerta de pago doble: el pago estaba listo y el cobro por pagar.
    expect(Object.values(h.fs.docs(COLLECTIONS.alerts))).toEqual([]);
    expect(cadenaOk()).toBe(true);
  });

  it("revocar el mandato mientras el POST está en vuelo: el pago no se bloquea (la plata pudo salir) y el success posterior no se lee como pago doble", async () => {
    await escenario({ monto: 4000 }); // processing en la 1.ª consulta, success en la 2.ª
    const { revocarMandato } = await import("@/lib/data/mandatos/acciones");
    proveedorConEfecto(async () => {
      const r = await revocarMandato({ mandatoId: "mdt-1" });
      expect(r).toMatchObject({ estado: "ok", mensaje: expect.stringMatching(/ya se está pagando con wallet/) });
    });
    const usadoAntes = h.fs.leer(COLLECTIONS.mandates, "mdt-1")!.usadoTotal as number;
    const resumen = await preparar();
    expect(await confirmarPagoWallet(resumen.firma)).toMatchObject({ ok: true, estado: "pending" });
    expect(h.fs.leer(COLLECTIONS.mandates, "mdt-1")!.estado).toBe("revocado");
    expect(pago().estado).toBe("listo");

    for (const esperado of ["processing", "success"] as const) {
      vi.setSystemTime(Date.now() + 6_000);
      expect(await reconsultarPagoWallet(PP)).toMatchObject({ ok: true, vista: { estado: esperado } });
    }
    expect(pago().estado).toBe("pagado_por_usuario");
    // La reserva del mandato no se liberó (la plata salió) ni se cobró dos veces.
    expect(h.fs.leer(COLLECTIONS.mandates, "mdt-1")!.usadoTotal).toBe(usadoAntes);
    expect(Object.values(h.fs.docs(COLLECTIONS.alerts))).toEqual([]);
  });

  it("revocar el mandato entre preparar y confirmar: la firma ya no sirve y no se llama a Payku", async () => {
    await escenario();
    const resumen = await preparar();
    const { revocarMandato } = await import("@/lib/data/mandatos/acciones");
    expect(await revocarMandato({ mandatoId: "mdt-1" })).toMatchObject({ estado: "ok" });
    expect(await confirmarPagoWallet(resumen.firma)).toMatchObject({ ok: false, codigo: "pago_no_disponible" });
    expect((h.proveedor as MockPayoutAdapter).crearPayout).not.toHaveBeenCalled();
    expect(payout()).toBeUndefined();
  });

  it("IDOR: otra pyme no puede ver, reconsultar ni preparar un pago ajeno, y la respuesta es la misma que si no existiera", async () => {
    await escenario();
    const resumen = await preparar();
    expect(await confirmarPagoWallet(resumen.firma)).toMatchObject({ ok: true });
    h.sesion = sesionReciente(OTRA);
    const inexistente = await reconsultarPagoWallet("pp-no-existe");
    expect(await reconsultarPagoWallet(PP)).toEqual(inexistente);
    expect(await vistaPagoWallet(PP)).toBeNull();
    expect(await prepararPagoWallet(PP)).toEqual(await prepararPagoWallet("pp-no-existe"));
    // La firma de la pyme dueña tampoco sirve con la sesión de otra (uid ligado).
    expect(await confirmarPagoWallet(resumen.firma)).toMatchObject({ ok: false, codigo: "firma_vencida" });
  });
});
