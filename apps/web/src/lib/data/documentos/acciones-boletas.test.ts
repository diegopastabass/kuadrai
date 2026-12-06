/**
 * T-46: `sincronizarSii` crea `receipts` (BHE emitidas) con `emisorRutIndex`
 * calculado con `blindIndexRut` y el pepper de blind index, desde el RUT que el
 * SII (mock) informa como emisor: el del perfil del contribuyente
 * (`users/{uid}.rutSealed`, escrito por el servidor). Firestore en memoria,
 * auditoría real y sellador real en modo emulador (KEK y pepper de prueba).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aadPara, blindIndexRut, verificarCadena } from "@kuadrai/crypto";
import { calcularDv, ReceiptSchema, type AuditEvent, type Receipt } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

type Sesion = { uid: string; roles: string[] };

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: null as Sesion | null,
  refresh: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));
vi.mock("@kuadrai/integrations/sii", async (importOriginal) => {
  const m = await importOriginal<typeof import("@kuadrai/integrations/sii")>();
  return { ...m, crearSiiConnector: (env: Record<string, string | undefined>, op: Record<string, unknown>) => m.crearSiiConnector(env, { ...op, latenciaMs: 0 }) };
});

// Modo emulador: el sellador usa la KEK de prueba y el pepper demo (como el seed).
vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "true");
vi.stubEnv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8080");
vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
vi.stubEnv("K_SERVICE", "");
vi.stubEnv("FIREBASE_APP_HOSTING", "");
vi.stubEnv("KUADRAI_SII_ADAPTER", "");

const { sincronizarSii, revocarConsentimientoSii } = await import("./acciones");
const { obtenerSealer, pepperBlindIndex } = await import("@/lib/crypto/sealer");
const { sembrarConsentimiento } = await import("./consentimiento-prueba");
const { idBoletaSii } = await import("./ids");

const UID = "u-diego";
const T0 = Date.UTC(2026, 10, 15, 15, 0, 0); // 2026-11-15 12:00 en Santiago
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_DIEGO = rut(15_222_333);
const RUT_OTRO = rut(16_444_555);

const boletas = (uid = UID) => (Object.values(h.fs.docs("receipts")) as unknown as Receipt[]).filter((r) => r.ownerUid === uid);
const auditoria = () => (Object.values(h.fs.docs("audit")) as unknown as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));

async function sembrarPerfil(uid: string, rutSellado: string | null, rutIndex?: string | null): Promise<void> {
  const datos: Record<string, unknown> = { uid, roles: ["freelancer"], nombreVisible: "Diego", tipoContribuyente: "persona_natural", llevaContabilidad: false, inicioActividades: true, creadoEn: 1 };
  if (rutSellado) datos.rutSealed = await obtenerSealer().seal(rutSellado, aadPara(uid, `users/${uid}`));
  const indice = rutIndex === undefined && rutSellado ? blindIndexRut(rutSellado, pepperBlindIndex()) : rutIndex;
  if (indice) datos.rutIndex = indice;
  h.fs.sembrar("users", uid, datos);
}

function estadoCompleto(): string {
  const cols = new Set(h.fs.commits.flat().map((w) => w.col));
  return JSON.stringify([...cols].map((c) => [c, h.fs.docs(c)]));
}

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

beforeEach(() => {
  h.fs = crearFirestoreMemoria();
  sembrarConsentimiento(h.fs, UID, "mock");
  h.sesion = { uid: UID, roles: ["freelancer"] };
  h.refresh.mockClear();
  vi.setSystemTime(T0);
});

describe("sincronizarSii: boletas con emisorRutIndex", () => {
  it("crea las BHE emitidas con emisorRutIndex = blindIndexRut(RUT del emisor), en el mismo lote que documentos y auditoría", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    const r = await sincronizarSii();
    expect(r.ok).toBe(true);
    expect(r.mensaje).toMatch(/Registramos \d+ boletas de honorarios\.$/);

    const bs = boletas();
    expect(bs.length).toBeGreaterThan(0);
    const esperado = blindIndexRut(RUT_DIEGO, pepperBlindIndex());
    for (const b of bs) {
      expect(ReceiptSchema.safeParse(b).success).toBe(true);
      expect(b).toMatchObject({ tipo: "BHE", origen: "mock", emisorRutIndex: esperado, creadoEn: T0, actualizadoEn: T0 });
      expect(b.id).toBe(idBoletaSii(UID, "mock", "BHE", b.folio));
      expect(b).not.toHaveProperty("agreementId");
      expect(b).not.toHaveProperty("cruce");
    }
    // Cada boleta tiene su documento SII (mismo folio): Mis cuentas las une por folio.
    const folios = new Set(Object.values(h.fs.docs("taxDocuments")).filter((d) => d.ownerUid === UID).map((d) => d.folio));
    for (const b of bs) expect(folios.has(b.folio)).toBe(true);

    const lote = h.fs.commits.at(-1)!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["taxDocuments", "obligations", "receipts", "audit", "auditHeads"]));
    expect(lote.every((w) => w.enTransaccion)).toBe(true);
    expect(lote.filter((w) => w.col === "receipts").every((w) => w.op === "create")).toBe(true);

    const ev = auditoria();
    expect(ev).toHaveLength(1);
    expect(ev[0]!.motivo).toMatch(new RegExp(`boletas_nuevas=${bs.length} boletas_sin_emisor=0 boletas_duplicadas=0$`));
    expect(verificarCadena(ev, { cabezaEsperada: (h.fs.leer("auditHeads", UID) as { hash: string }).hash }).ok).toBe(true);
  });

  it("el RUT del emisor no aparece en claro en ningún documento, respuesta ni auditoría", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    const r = await sincronizarSii();
    const cuerpo = RUT_DIEGO.split("-")[0]!;
    expect(estadoCompleto()).not.toContain(cuerpo);
    expect(JSON.stringify(r)).not.toContain(cuerpo);
  });

  it("emisor distinto del titular: el índice de la boleta no calza con el de otra persona", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    await sincronizarSii();
    const titularOtro = blindIndexRut(RUT_OTRO, pepperBlindIndex());
    for (const b of boletas()) expect(b.emisorRutIndex).not.toBe(titularOtro);
  });

  it("sincronizar dos veces no duplica ni reescribe las boletas (conserva cruce, acuerdo y actualizadoEn)", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    await sincronizarSii();
    const antes = boletas();
    const primera = antes[0]!;
    // La persona cruzó una boleta con su acuerdo: eso no se puede pisar.
    h.fs.sembrar("receipts", primera.id, { ...primera, agreementId: "ag-1", cruce: { estado: "calza", diferencias: [] }, actualizadoEn: T0 + 5 });

    vi.setSystemTime(T0 + 31_000);
    const r = await sincronizarSii();
    expect(r.ok).toBe(true);
    expect(r.mensaje).not.toMatch(/Registramos/);
    const despues = boletas();
    expect(despues.map((b) => b.id).sort()).toEqual(antes.map((b) => b.id).sort());
    expect(h.fs.leer("receipts", primera.id)).toMatchObject({ agreementId: "ag-1", cruce: { estado: "calza" }, actualizadoEn: T0 + 5 });
    for (const b of despues.filter((x) => x.id !== primera.id)) expect(b.actualizadoEn).toBe(T0);
    expect(auditoria().at(-1)!.motivo).toMatch(/boletas_nuevas=0 boletas_sin_emisor=0 boletas_duplicadas=0$/);
  });

  it("una boleta existente del seed (otro id, mismo folio) no se duplica ni se toca, aunque no tenga índice", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    await sincronizarSii();
    const una = boletas()[0]!;
    // Escenario: el seed ya tenía esa boleta (sin índice) con otro id.
    h.fs = crearFirestoreMemoria();
    sembrarConsentimiento(h.fs, UID, "mock");
    await sembrarPerfil(UID, RUT_DIEGO);
    const seed: Record<string, unknown> = { ...una, id: "rcpt-diego-001" };
    delete seed.emisorRutIndex;
    h.fs.sembrar("receipts", "rcpt-diego-001", seed);

    await sincronizarSii();
    expect(h.fs.leer("receipts", una.id)).toBeUndefined();
    expect(h.fs.leer("receipts", "rcpt-diego-001")).not.toHaveProperty("emisorRutIndex"); // sin migración
    expect(boletas().filter((b) => b.folio === una.folio)).toHaveLength(1);
    expect(auditoria().at(-1)!.motivo).toMatch(/boletas_duplicadas=1$/);
  });

  it.each([
    ["sin perfil", async () => undefined],
    ["perfil sin RUT", async () => sembrarPerfil(UID, null)],
    ["perfil con RUT sellado de otra persona que no calza con su rutIndex", async () => sembrarPerfil(UID, RUT_OTRO, blindIndexRut(RUT_DIEGO, pepperBlindIndex()))],
    ["perfil con sello ilegible", async () => h.fs.sembrar("users", UID, { uid: UID, rutSealed: { v: 1, ct: "Y3Q=", iv: "aXY=", tag: "dGFn", wrappedDek: "ZGVr", kmsKeyVersion: "local/v1" } })],
    ["perfil con rutSealed de otro tipo", async () => h.fs.sembrar("users", UID, { uid: UID, rutSealed: RUT_DIEGO })],
  ])("%s: las boletas se crean SIN emisorRutIndex (falla cerrado en el PayOut)", async (_c, preparar) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await preparar();
    const r = await sincronizarSii();
    expect(r.ok).toBe(true);
    const bs = boletas();
    expect(bs.length).toBeGreaterThan(0);
    for (const b of bs) expect(b).not.toHaveProperty("emisorRutIndex");
    expect(auditoria().at(-1)!.motivo).toMatch(new RegExp(`boletas_sin_emisor=${bs.length} `));
    expect(estadoCompleto()).not.toContain(RUT_DIEGO.split("-")[0]!);
    vi.mocked(console.error).mockRestore();
  });

  it("el sello del perfil está atado a su uid (AAD): copiado al perfil de otro, no sirve", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ajeno = await obtenerSealer().seal(RUT_DIEGO, aadPara("u-otra", "users/u-otra"));
    h.fs.sembrar("users", UID, { uid: UID, rutSealed: ajeno });
    await sincronizarSii();
    for (const b of boletas()) expect(b).not.toHaveProperty("emisorRutIndex");
    vi.mocked(console.error).mockRestore();
  });

  it("pyme (o sin rol freelancer) no crea boletas", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    h.sesion = { uid: UID, roles: ["pyme"] };
    await sincronizarSii();
    expect(boletas()).toEqual([]);
    h.sesion = { uid: UID, roles: [] };
    vi.setSystemTime(T0 + 31_000);
    await sincronizarSii();
    expect(boletas()).toEqual([]);
    expect(auditoria().every((e) => !e.motivo?.includes("boletas_"))).toBe(true);
  });

  it("si un id de boleta ya es de otro dueño, no se escribe nada (todo o nada)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await sembrarPerfil(UID, RUT_DIEGO);
    await sincronizarSii();
    const una = boletas()[0]!;
    h.fs = crearFirestoreMemoria();
    sembrarConsentimiento(h.fs, UID, "mock");
    await sembrarPerfil(UID, RUT_DIEGO);
    h.fs.sembrar("receipts", una.id, { ...una, ownerUid: "u-otra" });

    const r = await sincronizarSii();
    expect(r.ok).toBe(false);
    expect(Object.values(h.fs.docs("taxDocuments"))).toHaveLength(0);
    expect(boletas()).toEqual([]);
    expect(h.fs.leer("receipts", una.id)).toMatchObject({ ownerUid: "u-otra" });
    vi.mocked(console.error).mockRestore();
  });

  it("revocar la demo borra las boletas que creó, pero no las del seed ni las de otro dueño", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    await sincronizarSii();
    const creadas = boletas().length;
    h.fs.sembrar("receipts", "rcpt-diego-001", { ...boletas()[0]!, id: "rcpt-diego-001", folio: "999" });
    h.fs.sembrar("receipts", "mock-rcpt-ajena", { ...boletas()[0]!, id: "mock-rcpt-ajena", ownerUid: "u-otra" });

    const fd = new FormData();
    fd.set("origen", "mock");
    fd.set("confirmar", "si");
    const r = await revocarConsentimientoSii(null, fd);
    expect(r.ok).toBe(true);
    expect(r.mensaje).toContain(`También borramos ${creadas} boletas de honorarios de la demo.`);
    expect(Object.keys(h.fs.docs("receipts")).sort()).toEqual(["mock-rcpt-ajena", "rcpt-diego-001"]);
    expect(auditoria().at(-1)!.motivo).toMatch(new RegExp(`boletas_borradas=${creadas}$`));
  });

  it("M-1: revocar la demo conserva las boletas con acuerdo o cruce y las que usa un pago preparado", async () => {
    await sembrarPerfil(UID, RUT_DIEGO);
    await sincronizarSii();
    const todas = boletas();
    expect(todas.length).toBeGreaterThanOrEqual(3);
    const [conAcuerdo, conPago, conCruce] = todas;
    h.fs.sembrar("receipts", conAcuerdo!.id, { ...conAcuerdo!, agreementId: "agr-1" });
    h.fs.sembrar("receipts", conCruce!.id, { ...conCruce!, cruce: { estado: "calza" } });
    h.fs.sembrar("preparedPayments", "pp-1", { id: "pp-1", ownerUid: UID, receiptId: conPago!.id, estado: "pagado_por_usuario" });
    // Un pago de otro dueño no protege boletas de este usuario.
    const libre = todas[3];
    if (libre) h.fs.sembrar("preparedPayments", "pp-ajeno", { id: "pp-ajeno", ownerUid: "u-otra", receiptId: libre.id, estado: "listo" });

    const fd = new FormData();
    fd.set("origen", "mock");
    fd.set("confirmar", "si");
    const r = await revocarConsentimientoSii(null, fd);
    expect(r.ok).toBe(true);
    expect(r.mensaje).toContain("Conservamos 3 boletas");
    expect(Object.keys(h.fs.docs("receipts")).sort()).toEqual([conAcuerdo!.id, conPago!.id, conCruce!.id].sort());
    expect(auditoria().at(-1)!.motivo).toMatch(/boletas_conservadas=3$/);
  });
});
