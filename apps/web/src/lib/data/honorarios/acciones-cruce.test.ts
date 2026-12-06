/**
 * "Cruzar boleta" (T-19) con Firestore en memoria y auditoría REAL.
 * Se reemplazan solo la sesión, el Admin SDK y `next/cache`. Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { calcularRetencion, type AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-diego", roles: ["freelancer"] as string[] },
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({ requerirSesion: async () => h.sesion }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { cruzarBoletaAccion } = await import("./acciones-cruce");
const { LIMITE_CRUZAR, ultimaEmisionPrevia } = await import("./cruce");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const INICIAL = { estado: "inicial" } as const;
const base = (id: string, ownerUid = "u-diego"): Datos => ({ id, ownerUid, creadoEn: T0 - 1000, actualizadoEn: T0 - 1000 });

const acuerdo = (id: string, desde: string, hasta: string, extra: Datos = {}): Datos => ({
  ...base(id),
  freelancerUid: "u-diego",
  clienteId: "cp-austral",
  servicio: "Portal de clientes",
  tarifa: { unidad: "dia", monto: 85_000 },
  periodo: { desde, hasta },
  diasHabilesSolamente: true,
  permiteMedioDia: true,
  permiteHorasExtra: false,
  clienteRetiene: true,
  requiereBte: false,
  estado: "activo",
  origen: "manual",
  ...extra,
});

function boleta(id: string, bruto: number, extra: Datos = {}): Datos {
  const r = calcularRetencion(bruto, 1525);
  return {
    ...base(id),
    tipo: "BHE",
    folio: id.toUpperCase(),
    fechaEmision: "2026-11-10",
    periodo: { desde: "2026-11-02", hasta: "2026-11-06" },
    bruto,
    retencion: r.retencion,
    liquido: r.liquido,
    tasaBp: 1525,
    conRetencion: true,
    origen: "mock",
    ...extra,
  };
}

function sembrar() {
  const services: Record<string, Datos> = {};
  ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"].forEach((fecha, i) => {
    services[`s${i + 1}`] = { ...base(`s${i + 1}`), agreementId: "agr-1", fecha, cantidad: 1, estado: "confirmado", confirmationId: "conf-1" };
  });
  services.s9 = { ...base("s9"), agreementId: "agr-1", fecha: "2026-11-06", cantidad: 1, estado: "objetado", confirmationId: "conf-1" };
  h.fs = crearFirestoreMemoria({
    agreements: { "agr-1": acuerdo("agr-1", "2026-11-02", "2026-12-31") },
    services,
    receipts: {
      "rc-calza": boleta("rc-calza", 340_000, { agreementId: "agr-1" }),
      "rc-dia-mas": boleta("rc-dia-mas", 425_000, { agreementId: "agr-1" }),
      "rc-suelta": boleta("rc-suelta", 340_000),
      "rc-ajena": { ...boleta("rc-ajena", 340_000), ownerUid: "u-otra" },
    },
  });
}

function eventos(): AuditEvent[] {
  return (Object.values(h.fs.docs("audit")) as AuditEvent[]).filter((e) => e.ownerUid === "u-diego").sort((a, b) => a.id.localeCompare(b.id));
}
const cadenaOk = () => verificarCadena(eventos(), { cabezaEsperada: (h.fs.leer("auditHeads", "u-diego") as { hash: string }).hash }).ok;

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
beforeEach(() => {
  vi.setSystemTime(T0);
  h.sesion = { uid: "u-diego", roles: ["freelancer"] };
  sembrar();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => vi.useRealTimers());

describe("cruzarBoletaAccion", () => {
  it("calza: guarda el cruce y la auditoría en la misma transacción", async () => {
    const r = await cruzarBoletaAccion(INICIAL, { receiptId: "rc-calza" });
    expect(r).toMatchObject({ estado: "ok", mensaje: "La boleta calza con lo confirmado." });
    expect(h.fs.leer("receipts", "rc-calza")).toMatchObject({ cruce: { estado: "calza", diferencias: [] }, actualizadoEn: T0 });
    const lote = h.fs.commits.at(-1)!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["receipts", "audit", "auditHeads"]));
    expect(eventos()[0]).toMatchObject({
      accion: "boleta.cruzar",
      resultado: "ok",
      recurso: { coleccion: "receipts", id: "rc-calza" },
      motivo: "estado=calza;diferencias=0;vinculada=no;agreementId=agr-1",
    });
    expect(cadenaOk()).toBe(true);
  });

  it("día de más: diferencia exacta (los objetados no cuentan)", async () => {
    const r = await cruzarBoletaAccion(INICIAL, { receiptId: "rc-dia-mas" });
    expect(r).toMatchObject({ estado: "ok", mensaje: "La boleta no calza: hay 1 diferencia." });
    expect(h.fs.leer("receipts", "rc-dia-mas")).toMatchObject({
      cruce: { estado: "no_calza", diferencias: ["La boleta cobra 5 días ($425.000) y el cliente confirmó 4 días ($340.000): diferencia de 1 día, $85.000."] },
    });
  });

  it("vincula la boleta suelta si hay un solo acuerdo posible", async () => {
    const r = await cruzarBoletaAccion(INICIAL, { receiptId: "rc-suelta" });
    expect(r).toMatchObject({ estado: "ok" });
    expect(h.fs.leer("receipts", "rc-suelta")).toMatchObject({ agreementId: "agr-1", cruce: { estado: "calza" } });
    expect(eventos()[0]!.motivo).toBe("estado=calza;diferencias=0;vinculada=si;agreementId=agr-1");
  });

  it("no vincula si hay dos acuerdos posibles", async () => {
    h.fs.sembrar("agreements", "agr-2", acuerdo("agr-2", "2026-11-01", "2026-11-30"));
    await cruzarBoletaAccion(INICIAL, { receiptId: "rc-suelta" });
    const rc = h.fs.leer("receipts", "rc-suelta")!;
    expect(rc).not.toHaveProperty("agreementId");
    expect(rc.cruce).toEqual({ estado: "sin_acuerdo", diferencias: ["La boleta podría ser de 2 acuerdos: no la vinculamos sola para no equivocarnos."] });
  });

  it("sin acuerdo posible: sin_acuerdo", async () => {
    h.fs.sembrar("receipts", "rc-vieja", boleta("rc-vieja", 100_000, { fechaEmision: "2026-03-10", periodo: { desde: "2026-03-02", hasta: "2026-03-06" } }));
    await cruzarBoletaAccion(INICIAL, { receiptId: "rc-vieja" });
    expect(h.fs.leer("receipts", "rc-vieja")).toMatchObject({ cruce: { estado: "sin_acuerdo" } });
  });

  it("boleta ajena o inexistente: rechazo auditado sin tocar nada", async () => {
    expect(await cruzarBoletaAccion(INICIAL, { receiptId: "rc-ajena" })).toMatchObject({ estado: "error", errores: ["No encontramos esa boleta."] });
    expect(h.fs.leer("receipts", "rc-ajena")).not.toHaveProperty("cruce");
    expect(eventos()[0]).toMatchObject({ resultado: "rechazado", motivo: "codigo=boleta_no_encontrada" });
    expect(await cruzarBoletaAccion(INICIAL, { receiptId: "../x" })).toMatchObject({ estado: "error" });
  });

  it("exige rol freelancer", async () => {
    h.sesion = { uid: "u-diego", roles: ["pyme"] };
    expect(await cruzarBoletaAccion(INICIAL, { receiptId: "rc-calza" })).toMatchObject({ estado: "error" });
    expect(h.fs.leer("receipts", "rc-calza")).not.toHaveProperty("cruce");
  });

  it("dos boletas sin período en el mismo acuerdo: la segunda cubre lo posterior a la primera", async () => {
    h.fs.sembrar("receipts", "rc-sp1", boleta("rc-sp1", 170_000, { agreementId: "agr-1", fechaEmision: "2026-11-03", periodo: undefined }));
    h.fs.sembrar("receipts", "rc-sp2", boleta("rc-sp2", 170_000, { agreementId: "agr-1", fechaEmision: "2026-11-05", periodo: undefined }));
    // Las de prueba con período no deben estorbar: se sacan del acuerdo.
    for (const id of ["rc-calza", "rc-dia-mas"]) h.fs.sembrar("receipts", id, { ...h.fs.leer("receipts", id)!, agreementId: "agr-9" });
    await cruzarBoletaAccion(INICIAL, { receiptId: "rc-sp1" });
    await cruzarBoletaAccion(INICIAL, { receiptId: "rc-sp2" });
    expect(h.fs.leer("receipts", "rc-sp1")).toMatchObject({ cruce: { estado: "calza" } });
    expect(h.fs.leer("receipts", "rc-sp2")).toMatchObject({ cruce: { estado: "calza" } });
  });

  it("boleta sin período con otra del mismo día: queda por revisar, sin afirmar una diferencia de monto", async () => {
    h.fs.sembrar("receipts", "rc-a", boleta("rc-a", 425_000, { agreementId: "agr-1", fechaEmision: "2026-11-09", periodo: undefined }));
    h.fs.sembrar("receipts", "rc-b", boleta("rc-b", 85_000, { agreementId: "agr-1", fechaEmision: "2026-11-09", periodo: undefined }));
    const r = await cruzarBoletaAccion(INICIAL, { receiptId: "rc-a" });
    expect(r).toMatchObject({ estado: "ok", mensaje: "No podemos afirmar que la boleta calza: revisa los avisos antes de pagar." });
    const cruce = (h.fs.leer("receipts", "rc-a") as { cruce: { estado: string; diferencias: string[] } }).cruce;
    expect(cruce.estado).toBe("no_calza"); // el esquema aún no tiene "revisar"
    expect(cruce.diferencias).toHaveLength(1);
    expect(cruce.diferencias[0]).toMatch(/^No podemos saber qué días cubre esta boleta/);
    expect(eventos().at(-1)!.motivo).toMatch(/^estado=revisar;/);
  });

  it("ultimaEmisionPrevia", () => {
    const b = { id: "x", fechaEmision: "2026-11-10" };
    expect(ultimaEmisionPrevia(b, [b])).toBeNull();
    expect(ultimaEmisionPrevia(b, [b, { id: "a", fechaEmision: "2026-10-01" }, { id: "c", fechaEmision: "2026-11-02" }, { id: "d", fechaEmision: "2026-12-01" }])).toBe("2026-11-02");
    expect(ultimaEmisionPrevia(b, [{ id: "a", fechaEmision: "2026-11-10" }])).toBeUndefined();
  });

  it(`límite de ${LIMITE_CRUZAR.max} cruces por hora en rateLimits/{uid} con merge`, async () => {
    h.fs.sembrar("rateLimits", "u-diego", { siiSync: { ventanaInicio: T0, n: 1 }, cruzarBoleta: { ventanaInicio: T0, n: LIMITE_CRUZAR.max - 1 } });
    expect(await cruzarBoletaAccion(INICIAL, { receiptId: "rc-calza" })).toMatchObject({ estado: "ok" });
    const r = await cruzarBoletaAccion(INICIAL, { receiptId: "rc-dia-mas" });
    expect(r).toMatchObject({ estado: "error", errores: [expect.stringMatching(/^Espera un momento/)] });
    expect(h.fs.leer("receipts", "rc-dia-mas")).not.toHaveProperty("cruce");
    expect(h.fs.leer("rateLimits", "u-diego")).toMatchObject({ siiSync: { n: 1 }, cruzarBoleta: { n: LIMITE_CRUZAR.max } });
    vi.setSystemTime(T0 + LIMITE_CRUZAR.ventanaMs);
    expect(await cruzarBoletaAccion(INICIAL, { receiptId: "rc-dia-mas" })).toMatchObject({ estado: "ok" });
  });

  it("cadena de auditoría íntegra tras varios cruces", async () => {
    await cruzarBoletaAccion(INICIAL, { receiptId: "rc-calza" });
    await cruzarBoletaAccion(INICIAL, { receiptId: "rc-dia-mas" });
    await cruzarBoletaAccion(INICIAL, { receiptId: "rc-ajena" });
    expect(eventos()).toHaveLength(3);
    expect(cadenaOk()).toBe(true);
  });
});
