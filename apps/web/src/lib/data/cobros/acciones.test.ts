/**
 * Server Actions de cobros con Firestore en memoria, auditoría REAL, sellador
 * REAL en modo emulador (LocalKeyWrapper + KEK de prueba) y el proveedor mock
 * real de Payku. Solo se reemplazan la sesión, el Admin SDK y `next/cache`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aadPara, verificarCadena } from "@kuadrai/crypto";
import { MockPaymentAdapter, PaykuAdapter, crearAlmacenMock, type AlmacenMock } from "@kuadrai/integrations/payku";
import { SealedBoxSchema, type AuditEvent, type SealedBox } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-cami", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
  refresh: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fcobros" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));
// Real por defecto; un test hace fallar el sellador (plataforma sin KMS).
vi.mock("@/lib/crypto/sealer", async (original) => {
  const real = await original<typeof import("@/lib/crypto/sealer")>();
  return { ...real, obtenerSealer: vi.fn(real.obtenerSealer) };
});
// Real por defecto; un test fija la referencia para forzar colisiones.
vi.mock("./esquemas", async (original) => {
  const real = await original<typeof import("./esquemas")>();
  return { ...real, generarReferencia: vi.fn(real.generarReferencia) };
});

const { crearCobro, crearCobroDesdeFormulario, simularPagoDemo, actualizarEstadoCobro } = await import("./acciones");
const { generarReferencia } = await import("./esquemas");
const { notificacionAutentica } = await import("./politica");
const { obtenerSealer, pepperTokens } = await import("@/lib/crypto/sealer");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const HORA = 60 * 60_000;
const EMAIL = "pagos@austral-ficticia.cl";
const CLAVE_ALMACEN = Symbol.for("kuadrai.cobros.almacenMock");
const MENSAJE_ERROR_PROVEEDOR = "No pudimos crear el link de cobro. Inténtalo de nuevo en unos minutos.";

let almacen: AlmacenMock;

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  vi.stubEnv("KUADRAI_PAGOS_DEMO", "");
  vi.stubEnv("PAYKU_PUBLIC_TOKEN", "");
  vi.stubEnv("KUADRAI_ORIGEN_APP", "https://app.kuadrai.test");
  vi.stubEnv("KUADRAI_DEMO", "");
}

/** Producción simulada: build de producción, sin emuladores ni token de Payku. */
function entornoProduccion() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
  vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
}

function formulario(campos: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  return f;
}

const formCobro = (extra: Record<string, string> = {}) =>
  formulario({ monto: "$18.000", asunto: "Diseño de logo", emailPagador: ` ${EMAIL.toUpperCase()} `, ...extra });

function cobro(id: string, ownerUid: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0 - HORA,
    actualizadoEn: T0 - HORA,
    referencia: "KUA-ABCDEF",
    provider: "mock",
    providerId: "mock_KUA-ABCDEF",
    url: "https://checkout.mock.kuadrai.test/mock_KUA-ABCDEF",
    monto: 18_000,
    asunto: "Diseño de logo",
    estado: "enviado",
    origen: { tipo: "manual", id },
    ...extra,
  };
}

const auditoria = () => (Object.values(h.fs.docs("audit")) as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));
const cadenaValida = (uid: string) => {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string };
  return verificarCadena(auditoria().filter((e) => e.ownerUid === uid), { cabezaEsperada: cabeza.hash }).ok;
};
const espiaProveedor = () => vi.spyOn(MockPaymentAdapter.prototype, "crearCobro");

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
beforeEach(() => {
  vi.setSystemTime(T0);
  entornoEmulador();
  h.sesion = { uid: "u-cami", roles: ["freelancer"] };
  h.refresh.mockClear();
  vi.mocked(generarReferencia).mockClear();
  h.fs = crearFirestoreMemoria();
  almacen = crearAlmacenMock();
  (globalThis as Record<symbol, unknown>)[CLAVE_ALMACEN] = almacen;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => vi.useRealTimers());


/** Pepper ficticio armado en ejecución: un literal junto al nombre de la variable lo marca gitleaks. */
const PEPPER_FICTICIO = ["pepper", "de", "test"].join("-").padEnd(40, "-");
describe("crearCobro", () => {
  it("crea el cobro, la auditoría y la cabeza de la cadena en un mismo lote", async () => {
    const r = await crearCobro(formCobro());
    expect(r.ok).toBe(true);
    const { id, referencia, url } = r.cobro!;
    expect(referencia).toMatch(/^KUA-[A-HJKMNP-Z2-9]{6}$/);
    expect(url).toBe(`https://checkout.mock.kuadrai.test/mock_${referencia}`);

    expect(h.fs.leer("charges", id)).toMatchObject({
      id,
      ownerUid: "u-cami",
      referencia,
      provider: "mock",
      providerId: `mock_${referencia}`,
      url,
      monto: 18_000,
      asunto: "Diseño de logo",
      estado: "enviado",
      origen: { tipo: "manual", id },
      creadoEn: T0,
      actualizadoEn: T0,
    });
    const lote = h.fs.commits.find((l) => l.some((w) => w.col === "charges"))!;
    expect(lote.map((w) => `${w.op}:${w.col}`).sort()).toEqual(["create:audit", "create:charges", "set:auditHeads"]);
    expect(auditoria()).toEqual([
      expect.objectContaining({
        ownerUid: "u-cami",
        actor: { tipo: "usuario", id: "u-cami" },
        accion: "cobro.crear",
        resultado: "ok",
        motivo: "origen_manual_proveedor_mock",
        recurso: { coleccion: "charges", id },
      }),
    ]);
    expect(cadenaValida("u-cami")).toBe(true);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("el email del pagador queda sellado con AAD uid + ruta y nunca en claro", async () => {
    const r = await crearCobro(formCobro());
    const guardado = h.fs.leer("charges", r.cobro!.id)!;
    const caja = SealedBoxSchema.parse(guardado.pagadorEmailSealed) as SealedBox;
    expect(await obtenerSealer().open(caja, aadPara("u-cami", `charges/${r.cobro!.id}`))).toBe(EMAIL);
    await expect(obtenerSealer().open(caja, aadPara("u-otra", `charges/${r.cobro!.id}`))).rejects.toThrow();

    const todo = JSON.stringify([h.fs.docs("charges"), h.fs.docs("audit"), h.fs.docs("auditHeads"), h.fs.docs("rateLimits")]).toLowerCase();
    expect(todo).not.toContain(EMAIL);
    expect(todo).not.toContain("austral-ficticia");
  });

  it("urlnotify lleva el cobro (c) y una firma (t) que autentica solo ese cobro", async () => {
    const espia = espiaProveedor();
    const r = await crearCobro(formCobro());
    expect(espia).toHaveBeenCalledTimes(1);
    const entrada = espia.mock.calls[0]![0];
    expect(entrada).toMatchObject({ monto: 18_000, asunto: "Diseño de logo", emailPagador: EMAIL, urlRetorno: "https://app.kuadrai.test/pago/exitoso" });
    const notify = new URL(entrada.urlNotificacion!);
    expect(`${notify.origin}${notify.pathname}`).toBe("https://app.kuadrai.test/api/webhooks/payku");
    const c = notify.searchParams.get("c");
    const t = notify.searchParams.get("t");
    expect(c).toBe(r.cobro!.id);
    expect(notificacionAutentica(pepperTokens(), c, t)).toBe(true);
    expect(notificacionAutentica(pepperTokens(), "otro-cobro", t)).toBe(false);
  });

  it("sin sesión redirige y no escribe ni llama al proveedor", async () => {
    h.sesion = null;
    const espia = espiaProveedor();
    await expect(crearCobro(formCobro())).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(espia).not.toHaveBeenCalled();
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it.each(["18000.5", "18.000,50", "1,5", "-5", "0", "1e3", "abc", ""])("rechaza el monto %j sin escribir ni llamar al proveedor", async (monto) => {
    const espia = espiaProveedor();
    const r = await crearCobro(formCobro({ monto }));
    expect(r.ok).toBe(false);
    expect(r.errores?.monto).toBeTruthy();
    expect(espia).not.toHaveBeenCalled();
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("rechaza email y asunto inválidos", async () => {
    const r = await crearCobro(formulario({ monto: "1000", asunto: " ", emailPagador: "no-es-correo" }));
    expect(r).toMatchObject({ ok: false, errores: { asunto: expect.any(String), emailPagador: expect.any(String) } });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("campos extra del formulario no se cuelan en el cobro (dueño, estado, monto)", async () => {
    const r = await crearCobro(formCobro({ ownerUid: "u-otra", estado: "pagado", provider: "payku", id: "pisado" }));
    const guardado = h.fs.leer("charges", r.cobro!.id)!;
    expect(guardado).toMatchObject({ ownerUid: "u-cami", estado: "enviado", provider: "mock" });
    expect(r.cobro!.id).not.toBe("pisado");
    expect(h.fs.leer("charges", "pisado")).toBeUndefined();
  });

  it("si el proveedor falla, no guarda el cobro", async () => {
    espiaProveedor().mockRejectedValueOnce(new Error("red"));
    const r = await crearCobro(formCobro());
    expect(r).toEqual({ ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR });
    expect(h.fs.docs("charges")).toEqual({});
    expect(h.fs.docs("audit")).toEqual({});
  });

  it("si la transacción falla tras crear en el proveedor, audita cobro_huerfano_proveedor sin PII", async () => {
    const original = MockPaymentAdapter.prototype.crearCobro;
    espiaProveedor().mockImplementationOnce(async function (this: MockPaymentAdapter, input) {
      const creado = await original.call(this, input);
      h.fs.fallarProximoCommit();
      return creado;
    });
    const r = await crearCobro(formCobro());
    expect(r).toEqual({ ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR });
    expect(h.fs.docs("charges")).toEqual({});
    const [evento] = auditoria();
    expect(evento).toMatchObject({ ownerUid: "u-cami", accion: "cobro.crear", resultado: "error", recurso: { coleccion: "charges" } });
    expect(evento!.motivo).toMatch(/^cobro_huerfano_proveedor:mock_KUA-[A-Z0-9]{6}$/);
    expect(JSON.stringify(evento)).not.toContain("austral");
    expect(cadenaValida("u-cami")).toBe(true);
  });

  it("si además falla la auditoría del huérfano, responde el error genérico sin lanzar", async () => {
    const original = MockPaymentAdapter.prototype.crearCobro;
    espiaProveedor().mockImplementationOnce(async function (this: MockPaymentAdapter, input) {
      const creado = await original.call(this, input);
      vi.spyOn(h.fs.db, "runTransaction").mockRejectedValue(new Error("UNAVAILABLE"));
      return creado;
    });
    await expect(crearCobro(formCobro())).resolves.toEqual({ ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR });
    expect(h.fs.docs("charges")).toEqual({});
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("si otra petición toma la referencia entre la consulta y la transacción, no duplica y deja rastro", async () => {
    vi.mocked(generarReferencia).mockReturnValueOnce("KUA-RACE22");
    espiaProveedor().mockImplementationOnce(async (input) => {
      h.fs.sembrar("charges", "intruso", cobro("intruso", "u-otra", { referencia: input.referencia }));
      return { providerId: `mock_${input.referencia}`, url: `https://checkout.mock.kuadrai.test/mock_${input.referencia}` };
    });
    const r = await crearCobro(formCobro());
    expect(r.ok).toBe(false);
    expect(Object.keys(h.fs.docs("charges"))).toEqual(["intruso"]);
    expect(auditoria().map((e) => e.motivo)).toEqual(["cobro_huerfano_proveedor:mock_KUA-RACE22"]);
  });

  it("tras 3 referencias ocupadas se rinde sin llamar al proveedor", async () => {
    h.fs.sembrar("charges", "previo", cobro("previo", "u-cami", { referencia: "KUA-OCUPA2" }));
    vi.mocked(generarReferencia).mockReturnValueOnce("KUA-OCUPA2").mockReturnValueOnce("KUA-OCUPA2").mockReturnValueOnce("KUA-OCUPA2");
    const espia = espiaProveedor();
    const r = await crearCobro(formCobro());
    expect(r).toEqual({ ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR });
    expect(espia).not.toHaveBeenCalled();
    expect(generarReferencia).toHaveBeenCalledTimes(3);
  });

  it("el cobro 21 dentro de la hora se rechaza sin llamar al proveedor", async () => {
    h.fs.sembrar("rateLimits", "u-cami", { siiSync: { ventanaInicio: 5, n: 3 } });
    for (let i = 0; i < 20; i++) expect((await crearCobro(formCobro())).ok).toBe(true);
    const espia = espiaProveedor();
    vi.setSystemTime(T0 + HORA - 1);
    const r = await crearCobro(formCobro());
    expect(r.ok).toBe(false);
    expect(r.mensaje).toContain("20 cobros por hora");
    expect(espia).not.toHaveBeenCalled();
    expect(Object.keys(h.fs.docs("charges"))).toHaveLength(20);
    expect(h.fs.leer("rateLimits", "u-cami")).toEqual({ siiSync: { ventanaInicio: 5, n: 3 }, crearCobro: { ventanaInicio: T0, n: 20 } });
    expect(h.fs.escriturasEn("rateLimits").every((w) => w.op === "set" && w.merge === true)).toBe(true);
  });

  it("en producción simulada sin token falla cerrado sin escribir nada", async () => {
    entornoProduccion();
    const r = await crearCobro(formCobro());
    expect(r).toEqual({ ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("si el sellador falla (sin KMS), responde error de configuración sin consumir cupo ni llamar al proveedor", async () => {
    vi.mocked(obtenerSealer).mockImplementationOnce(() => {
      throw new Error("Cifrado de campos no configurado");
    });
    const espia = espiaProveedor();
    const r = await crearCobro(formCobro());
    expect(r).toEqual({ ok: false, mensaje: expect.stringContaining("configuración") });
    expect(espia).not.toHaveBeenCalled();
    expect(h.fs.commits.flat()).toHaveLength(0);
    expect(h.fs.docs("rateLimits")).toEqual({});
  });

  it("rechaza montos sobre el tope por cobro ($5.000.000)", async () => {
    const espia = espiaProveedor();
    const r = await crearCobro(formCobro({ monto: "5.000.001" }));
    expect(r).toMatchObject({ ok: false, errores: { monto: "El monto máximo por cobro es $5.000.000." } });
    expect(espia).not.toHaveBeenCalled();
  });

  describe("en la plataforma", () => {
    function entornoPlataforma(origen: string) {
      const sealer = obtenerSealer(); // sellador de prueba, obtenido aún en modo emulador
      vi.mocked(obtenerSealer).mockReturnValue(sealer);
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
      vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
      vi.stubEnv("K_SERVICE", "kuadrai-web");
      vi.stubEnv("PAYKU_PUBLIC_TOKEN", "tkpu-ficticio");
      vi.stubEnv("KUADRAI_PEPPER_TOKENS", PEPPER_FICTICIO);
      vi.stubEnv("KUADRAI_ORIGEN_APP", origen);
    }

    it.each(["", "http://kuadrai.test", "no es url"])("sin URL pública https (%j) falla cerrado antes del cupo y de Payku", async (origen) => {
      entornoPlataforma(origen);
      const espia = vi.spyOn(PaykuAdapter.prototype, "crearCobro").mockRejectedValue(new Error("no debe llamarse"));
      const r = await crearCobro(formCobro());
      expect(r).toEqual({ ok: false, mensaje: expect.stringContaining("configuración") });
      expect(espia).not.toHaveBeenCalled();
      expect(h.fs.commits.flat()).toHaveLength(0);
    });

    it("con URL pública https crea el cobro con urlnotify", async () => {
      entornoPlataforma("https://app.kuadrai.test");
      const espia = vi.spyOn(PaykuAdapter.prototype, "crearCobro").mockResolvedValue({ providerId: "trx1", url: "https://des.payku.cl/g/trx1" });
      const r = await crearCobro(formCobro());
      expect(r.ok).toBe(true);
      expect(espia.mock.calls[0]![0].urlNotificacion).toMatch(/^https:\/\/app\.kuadrai\.test\/api\/webhooks\/payku\?c=/);
    });
  });

  it("crearCobroDesdeFormulario delega en crearCobro", async () => {
    const r = await crearCobroDesdeFormulario(null, formCobro());
    expect(r.ok).toBe(true);
    expect(Object.keys(h.fs.docs("charges"))).toEqual([r.cobro!.id]);
  });
});

describe("simularPagoDemo", () => {
  beforeEach(() => {
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
    h.fs.sembrar("charges", "ajeno", cobro("ajeno", "u-otra", { referencia: "KUA-AJENO2", providerId: "mock_KUA-AJENO2" }));
  });

  it("pasa a pagado por el camino de conciliación con motivo pago_simulado_demo", async () => {
    await simularPagoDemo(formulario({ cobroId: "c1", $ACTION_ID_abc: "" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({
      estado: "pagado",
      pagadoEn: T0,
      verificadoEn: T0,
      ultimaConsultaEn: T0,
      ultimoMotivo: "pago_simulado_demo",
      reconsultaPendiente: false,
    });
    expect(auditoria()).toEqual([
      expect.objectContaining({ actor: { tipo: "usuario", id: "u-cami" }, accion: "cobro.conciliar", resultado: "ok", motivo: "pago_simulado_demo" }),
      expect.objectContaining({ actor: { tipo: "usuario", id: "u-cami" }, accion: "cartola.abono_demo", resultado: "ok", motivo: "cobro=c1;demo=1" }),
    ]);
    expect(h.fs.commits.at(-2)!.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "charges"]);
    expect(h.fs.commits.at(-1)!.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "bankMovements"]);
    expect(cadenaValida("u-cami")).toBe(true);
    expect(h.refresh).toHaveBeenCalled();
  });

  it("deja el abono en la cartola con la referencia en la glosa, sin conciliarlo", async () => {
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    const c = h.fs.leer("charges", "c1")!;
    expect(h.fs.leer("bankMovements", "mvd-c1")).toMatchObject({
      ownerUid: "u-cami",
      monto: c.monto,
      glosaEnmascarada: `ABONO DEMO TRANSF REF ${c.referencia}`,
      estado: "sin_conciliar",
      cartolaId: "cartola-abonos-demo",
    });
  });

  it("simularlo de nuevo sobre un cobro pagado no hace nada", async () => {
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    const commits = h.fs.commits.length;
    vi.setSystemTime(T0 + 60_000);
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    expect(h.fs.commits).toHaveLength(commits);
    expect(auditoria()).toHaveLength(2);
  });

  it("rechaza cobros ajenos (IDOR)", async () => {
    await simularPagoDemo(formulario({ cobroId: "ajeno" }));
    expect(h.fs.leer("charges", "ajeno")).toMatchObject({ estado: "enviado" });
    expect(h.fs.commits.flat()).toHaveLength(0);
    expect(almacen.cobros.size).toBe(0);
  });

  it("en producción simulada no existe", async () => {
    entornoProduccion();
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "enviado" });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("KUADRAI_PAGOS_DEMO=true con NODE_ENV=production no la habilita", async () => {
    vi.stubEnv("KUADRAI_PAGOS_DEMO", "true");
    vi.stubEnv("NODE_ENV", "production");
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("con Payku configurado no existe", async () => {
    vi.stubEnv("PAYKU_PUBLIC_TOKEN", "tkpu-ficticio");
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("sin sesión redirige", async () => {
    h.sesion = null;
    await expect(simularPagoDemo(formulario({ cobroId: "c1" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it.each([
    ["claves extra", { cobroId: "c1", estado: "pagado" }],
    ["id inválido", { cobroId: "../c1" }],
    ["sin id", {}],
  ])("rechaza la entrada con %s", async (_caso, campos) => {
    await simularPagoDemo(formulario(campos as Record<string, string>));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("ignora cobros que no son del mock, sin providerId o que ya no esperan pago", async () => {
    h.fs.sembrar("charges", "pk", cobro("pk", "u-cami", { provider: "payku", providerId: "trx_1" }));
    h.fs.sembrar("charges", "sinid", cobro("sinid", "u-cami", { providerId: undefined }));
    h.fs.sembrar("charges", "rech", cobro("rech", "u-cami", { estado: "rechazado" }));
    for (const cobroId of ["pk", "sinid", "rech", "no-existe"]) await simularPagoDemo(formulario({ cobroId }));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("si el mock no puede registrar el cobro, no concilia", async () => {
    h.fs.sembrar("charges", "raro", cobro("raro", "u-cami", { providerId: "mock.con.puntos" }));
    await simularPagoDemo(formulario({ cobroId: "raro" }));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("rehidrata un cobro mock del seed y luego lo concilia", async () => {
    expect(almacen.cobros.has("mock_KUA-ABCDEF")).toBe(false);
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    expect(almacen.cobros.get("mock_KUA-ABCDEF")).toMatchObject({ estado: "success", monto: 18_000 });
  });
});

describe("actualizarEstadoCobro", () => {
  const registrarEnMock = (estado: "register" | "success" = "register") => {
    const mock = new MockPaymentAdapter(almacen);
    mock.registrarExistente({ providerId: "mock_KUA-ABCDEF", referencia: "KUA-ABCDEF", monto: 18_000 });
    if (estado === "success") mock.simularPago("mock_KUA-ABCDEF", "success");
  };

  it("respeta el enfriamiento de 10 s y luego limpia reconsultaPendiente", async () => {
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { ultimaConsultaEn: T0 - 5_000 }));
    registrarEnMock();
    await actualizarEstadoCobro(formulario({ cobroId: "c1" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({ ultimaConsultaEn: T0 - 5_000, reconsultaPendiente: true });

    vi.setSystemTime(T0 + 5_000); // 10 s desde la última consulta exitosa
    await actualizarEstadoCobro(formulario({ cobroId: "c1" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "enviado", ultimaConsultaEn: T0 + 5_000, reconsultaPendiente: false });
    expect(auditoria()).toHaveLength(0); // el pago sigue en curso: nada que auditar
    expect(h.refresh).toHaveBeenCalledTimes(2);
  });

  it("con el pago hecho en el proveedor lo concilia y audita", async () => {
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { reconsultaPendiente: true }));
    registrarEnMock("success");
    await actualizarEstadoCobro(formulario({ cobroId: "c1" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "pagado", reconsultaPendiente: false });
    expect(auditoria().map((e) => [e.accion, e.motivo, e.actor.id])).toEqual([["cobro.conciliar", "pago_simulado_demo", "u-cami"]]);
  });

  it("rechaza cobros ajenos (IDOR)", async () => {
    h.fs.sembrar("charges", "ajeno", cobro("ajeno", "u-otra", { reconsultaPendiente: true }));
    registrarEnMock("success");
    await actualizarEstadoCobro(formulario({ cobroId: "ajeno" }));
    expect(h.fs.leer("charges", "ajeno")).toMatchObject({ estado: "enviado", reconsultaPendiente: true });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("sin sesión redirige", async () => {
    h.sesion = null;
    await expect(actualizarEstadoCobro(formulario({ cobroId: "c1" }))).rejects.toThrow("NEXT_REDIRECT");
  });

  it("rechaza claves extra e ids inválidos", async () => {
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
    registrarEnMock("success");
    await actualizarEstadoCobro(formulario({ cobroId: "c1", ownerUid: "u-cami" }));
    await actualizarEstadoCobro(formulario({ cobroId: "c 1" }));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("no hace nada sin providerId ni con el proveedor mal configurado", async () => {
    h.fs.sembrar("charges", "sinid", cobro("sinid", "u-cami", { providerId: undefined }));
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
    await actualizarEstadoCobro(formulario({ cobroId: "sinid" }));
    entornoProduccion();
    await actualizarEstadoCobro(formulario({ cobroId: "c1" }));
    expect(h.fs.commits.flat()).toHaveLength(0);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("demo: rehidrata el cobro mock (p. ej. del seed tras reiniciar) en vez de auditar consulta_proveedor_fallida", async () => {
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
    expect(almacen.cobros.has("mock_KUA-ABCDEF")).toBe(false);
    await actualizarEstadoCobro(formulario({ cobroId: "c1" }));
    expect(almacen.cobros.get("mock_KUA-ABCDEF")).toMatchObject({ estado: "register", monto: 18_000 });
    expect(auditoria()).toHaveLength(0);
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "enviado", ultimaConsultaEn: T0 });
  });

  it("un cobro de otro proveedor que el activo no se toca", async () => {
    h.fs.sembrar("charges", "pk", cobro("pk", "u-cami", { provider: "payku", providerId: "trx_1" }));
    await actualizarEstadoCobro(formulario({ cobroId: "pk" }));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });
});

describe("modo demo en la nube (T-53)", () => {
  /** App Hosting con KUADRAI_DEMO=1, sin token de Payku ni emuladores. */
  function entornoNubeDemo() {
    const sealer = obtenerSealer(); // sellador de prueba, obtenido aún en modo emulador
    vi.mocked(obtenerSealer).mockReturnValue(sealer);
    entornoProduccion();
    vi.stubEnv("K_SERVICE", "kuadrai-web");
    vi.stubEnv("KUADRAI_DEMO", "1");
    vi.stubEnv("PAYKU_ENV", "development");
    vi.stubEnv("KUADRAI_PEPPER_TOKENS", PEPPER_FICTICIO);
  }

  beforeEach(() => {
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
  });

  it("Simular pago funciona por el mismo camino de conciliación", async () => {
    entornoNubeDemo();
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "pagado", ultimoMotivo: "pago_simulado_demo" });
    expect(cadenaValida("u-cami")).toBe(true);
  });

  it("sin la bandera, o con token sandbox de Payku, Simular pago no existe", async () => {
    entornoNubeDemo();
    vi.stubEnv("KUADRAI_DEMO", "");
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    vi.stubEnv("KUADRAI_DEMO", "1");
    vi.stubEnv("PAYKU_PUBLIC_TOKEN", "tkpu-ficticio");
    await simularPagoDemo(formulario({ cobroId: "c1" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "enviado" });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("tras reiniciar la instancia (almacén vacío), Actualizar estado no marca pagado ni rompe", async () => {
    entornoNubeDemo();
    expect(almacen.cobros.size).toBe(0);
    await expect(actualizarEstadoCobro(formulario({ cobroId: "c1" }))).resolves.toBeUndefined();
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "enviado" });
    expect(auditoria().filter((e) => e.resultado === "ok")).toHaveLength(0);
  });

  it("una reconsulta sin rehidratar (como el webhook de Payku) sobre un cobro que el almacén no conoce falla cerrado", async () => {
    entornoNubeDemo();
    const { procesarNotificacionPayku } = await import("./conciliacion");
    const { depsConciliacionFirestore } = await import("./repositorio");
    const { obtenerProveedor } = await import("./proveedor");
    await procesarNotificacionPayku({ cobroId: "c1" }, depsConciliacionFirestore(obtenerProveedor(), { tipo: "webhook", id: "payku" }));
    expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "enviado" });
    expect(auditoria().map((e) => [e.accion, e.resultado, e.motivo])).toEqual([["cobro.conciliar", "error", "consulta_proveedor_fallida"]]);
  });
});
