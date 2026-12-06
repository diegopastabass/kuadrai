/**
 * Repositorio de cobros con Firestore en memoria y la auditoría REAL
 * (`@/lib/audit/registrar`): listado sin campos sellados, lectura con dueño,
 * cupo de cobros por hora y dependencias de conciliación (reserva con
 * enfriamiento, aplicación transaccional e idempotente).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { MockPaymentAdapter, crearAlmacenMock, type AlmacenMock } from "@kuadrai/integrations/payku";
import type { AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-cami", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fcobros" });
    return h.sesion;
  },
}));

const { listarCobros, leerCobroPropio, reservarCupoCobro, depsConciliacionFirestore, cobroEnPagoWallet } = await import("./repositorio");
const { idAlertaPagoDoble, resumenPagoDoble } = await import("@/lib/data/alertas/pago-doble");
const { procesarNotificacionPayku } = await import("./conciliacion");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const HORA = 60 * 60_000;
const SELLADO = { v: 1, ct: "Y3Q=", iv: "aXY=", tag: "dGFn", wrappedDek: "ZGVr", kmsKeyVersion: "local/v1" };

function cobro(id: string, ownerUid: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0 - HORA,
    actualizadoEn: T0 - HORA,
    referencia: `KUA-${id.toUpperCase().padEnd(6, "X").slice(0, 6)}`,
    provider: "mock",
    providerId: `mock_${id}`,
    url: `https://checkout.mock.kuadrai.test/mock_${id}`,
    monto: 18_000,
    asunto: "Diseño de logo",
    estado: "enviado",
    origen: { tipo: "manual", id },
    pagadorEmailSealed: SELLADO,
    ...extra,
  };
}

const auditoria = () => (Object.values(h.fs.docs("audit")) as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));
const cadenaValida = (uid: string) => {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string };
  return verificarCadena(auditoria().filter((e) => e.ownerUid === uid), { cabezaEsperada: cabeza.hash }).ok;
};

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
beforeEach(() => {
  vi.setSystemTime(T0);
  h.sesion = { uid: "u-cami", roles: ["freelancer"] };
  h.fs = crearFirestoreMemoria();
});
afterAll(() => vi.useRealTimers());

describe("listarCobros", () => {
  beforeEach(() => {
    h.fs.sembrar("charges", "viejo", cobro("viejo", "u-cami", { creadoEn: T0 - 3 * HORA }));
    h.fs.sembrar("charges", "nuevo", cobro("nuevo", "u-cami", { creadoEn: T0 - 1000, reconsultaPendiente: true }));
    h.fs.sembrar("charges", "sinurl", cobro("sinurl", "u-cami", { creadoEn: T0 - 2 * HORA, url: undefined }));
    h.fs.sembrar("charges", "ajeno", cobro("ajeno", "u-otra"));
    h.fs.sembrar("charges", "roto", { id: "roto", ownerUid: "u-cami", monto: 1.5 });
  });

  it("devuelve solo los cobros del usuario, más recientes primero y sin campos sellados", async () => {
    const filas = await listarCobros("u-cami");
    expect(filas.map((f) => f.id)).toEqual(["nuevo", "sinurl", "viejo"]);
    for (const f of filas) {
      expect(Object.keys(f).sort()).toEqual(
        ["asunto", "creadoEn", "estado", "id", "monto", "provider", "referencia", "reconsultaPendiente", ...(f.url ? ["url"] : [])].sort(),
      );
      expect(JSON.stringify(f)).not.toContain("wrappedDek");
    }
    expect(filas[0]).toMatchObject({ reconsultaPendiente: true, url: "https://checkout.mock.kuadrai.test/mock_nuevo" });
    expect(filas[1]).not.toHaveProperty("url");
    expect(filas[2]?.reconsultaPendiente).toBe(false);
  });

  it("rechaza pedir los cobros de otro uid (IDOR)", async () => {
    await expect(listarCobros("u-otra")).rejects.toThrow("No autorizado");
  });

  // T-46: el aviso "comparte el link o pide el correo del comprador".
  it("expone pagadorEmailEsPropio solo cuando el cobro lo trae en true; ausente o false no agrega la clave", async () => {
    h.fs.sembrar("charges", "propio", cobro("propio", "u-cami", { creadoEn: T0 - 10, pagadorEmailEsPropio: true }));
    h.fs.sembrar("charges", "ajenofalse", cobro("ajenofalse", "u-cami", { creadoEn: T0 - 20, pagadorEmailEsPropio: false }));
    const filas = new Map((await listarCobros("u-cami")).map((f) => [f.id, f]));
    expect(filas.get("propio")).toMatchObject({ pagadorEmailEsPropio: true, url: expect.any(String) });
    expect(filas.get("ajenofalse")).not.toHaveProperty("pagadorEmailEsPropio");
    // Cobros antiguos, sin el campo: la vista no lo inventa.
    expect(filas.get("viejo")).not.toHaveProperty("pagadorEmailEsPropio");
  });

  it("un pagadorEmailEsPropio corrupto (no booleano) invalida el documento: no se lista", async () => {
    h.fs.sembrar("charges", "corrupto", cobro("corrupto", "u-cami", { pagadorEmailEsPropio: "true" }));
    const filas = await listarCobros("u-cami");
    expect(filas.map((f) => f.id)).not.toContain("corrupto");
  });

  it("con pago con wallet en curso, el aviso se mantiene pero el link no", async () => {
    h.fs.sembrar("charges", "propio-wallet", cobro("propio-wallet", "u-cami", { pagadorEmailEsPropio: true }));
    h.fs.sembrar("payouts", "pp-propio-wallet", {
      id: "pp-propio-wallet",
      ownerUid: "u-rodrigo",
      creadoEn: T0 - 1000,
      actualizadoEn: T0 - 1000,
      preparedPaymentId: "pp-propio-wallet",
      chargeId: "propio-wallet",
      cobradorId: "u-cami",
      payoutAccountId: "pa-1",
      monto: 18_000,
      estado: "pending",
      firmaHash: "f".repeat(64),
    });
    const fila = (await listarCobros("u-cami")).find((f) => f.id === "propio-wallet");
    expect(fila).toMatchObject({ pagadorEmailEsPropio: true, enPagoWallet: true });
    expect(fila).not.toHaveProperty("url");
  });

  it("sin sesión redirige al login", async () => {
    h.sesion = null;
    await expect(listarCobros("u-cami")).rejects.toThrow("NEXT_REDIRECT");
  });

  // Antes: `limit(200)` sin orderBy podía dejar fuera los más recientes.
  it("con más de 200 cobros, el más reciente igual aparece en la lista", async () => {
    for (let i = 0; i < 200; i++) h.fs.sembrar("charges", `a${String(i).padStart(3, "0")}`, cobro(`a${i}`, "u-cami", { creadoEn: T0 - 10 * HORA + i }));
    h.fs.sembrar("charges", "zz-reciente", cobro("zz-reciente", "u-cami", { creadoEn: T0 }));
    const filas = await listarCobros("u-cami");
    expect(filas[0]?.id).toBe("zz-reciente");
  });
});

/** `payouts/pp-<chargeId>` de la pyme u-rodrigo hacia el cobro de u-cami (sintético). */
function payout(chargeId: string, extra: Datos = {}): Datos {
  return {
    id: `pp-${chargeId}`,
    ownerUid: "u-rodrigo",
    creadoEn: T0 - 1000,
    actualizadoEn: T0 - 1000,
    preparedPaymentId: `pp-${chargeId}`,
    chargeId,
    cobradorId: "u-cami",
    payoutAccountId: "pa-1",
    monto: 18_000,
    estado: "pending",
    firmaHash: "f".repeat(64),
    ...extra,
  };
}

describe("listarCobros con pago con wallet (T-44d, M2)", () => {
  beforeEach(() => {
    for (const id of ["libre", "enpago", "hecho", "fallido", "ilegible", "nocalza", "incierto"]) h.fs.sembrar("charges", id, cobro(id, "u-cami"));
    h.fs.sembrar("payouts", "pp-enpago", payout("enpago"));
    h.fs.sembrar("payouts", "pp-hecho", payout("hecho", { estado: "success" }));
    h.fs.sembrar("payouts", "pp-fallido", payout("fallido", { estado: "fallido" }));
    h.fs.sembrar("payouts", "pp-ilegible", payout("ilegible", { estado: "???" }));
    h.fs.sembrar("payouts", "pp-nocalza", payout("nocalza", { estado: "fallido", chargeId: "otro" }));
    h.fs.sembrar("payouts", "pp-incierto", payout("incierto", { estado: "incierto" }));
  });

  it("oculta el link y marca enPagoWallet con un payout distinto de fallido, ilegible o que no calza; fallido deja el link", async () => {
    const filas = new Map((await listarCobros("u-cami")).map((f) => [f.id, f]));
    expect(filas.get("libre")).toMatchObject({ url: expect.any(String) });
    expect(filas.get("libre")).not.toHaveProperty("enPagoWallet");
    expect(filas.get("fallido")).toMatchObject({ url: expect.any(String) });
    expect(filas.get("fallido")).not.toHaveProperty("enPagoWallet");
    for (const id of ["enpago", "hecho", "ilegible", "nocalza", "incierto"]) {
      expect(filas.get(id), id).toMatchObject({ enPagoWallet: true });
      expect(filas.get(id), id).not.toHaveProperty("url");
    }
  });

  it("cobroEnPagoWallet (para Simular pago): mismo criterio, y falla cerrado si la lectura falla", async () => {
    await expect(cobroEnPagoWallet({ id: "libre", ownerUid: "u-cami" })).resolves.toBe(false);
    await expect(cobroEnPagoWallet({ id: "fallido", ownerUid: "u-cami" })).resolves.toBe(false);
    await expect(cobroEnPagoWallet({ id: "enpago", ownerUid: "u-cami" })).resolves.toBe(true);
    await expect(cobroEnPagoWallet({ id: "ilegible", ownerUid: "u-cami" })).resolves.toBe(true);
    // Un payout que apunta a otro cobrador no calza: falla cerrado.
    await expect(cobroEnPagoWallet({ id: "libre-x", ownerUid: "u-cami" })).resolves.toBe(false);
    h.fs.sembrar("payouts", "pp-libre-x", payout("libre-x", { cobradorId: "u-otra", estado: "fallido" }));
    await expect(cobroEnPagoWallet({ id: "libre-x", ownerUid: "u-cami" })).resolves.toBe(true);
  });
});

describe("leerCobroPropio", () => {
  beforeEach(() => {
    h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { ultimaConsultaEn: T0 - 5000, ultimoMotivo: "x", reconsultaPendiente: true }));
    h.fs.sembrar("charges", "ajeno", cobro("ajeno", "u-otra"));
    h.fs.sembrar("charges", "roto", { id: "roto", ownerUid: "u-cami" });
  });

  it("devuelve el cobro del dueño listo para conciliar", async () => {
    await expect(leerCobroPropio("u-cami", "c1")).resolves.toEqual({
      id: "c1",
      ownerUid: "u-cami",
      referencia: "KUA-C1XXXX",
      monto: 18_000,
      provider: "mock",
      providerId: "mock_c1",
      estado: "enviado",
      ultimaConsultaEn: T0 - 5000,
      ultimoMotivo: "x",
      reconsultaPendiente: true,
    });
  });

  it("devuelve null para cobros ajenos, inexistentes, corruptos o ids inválidos", async () => {
    await expect(leerCobroPropio("u-cami", "ajeno")).resolves.toBeNull();
    await expect(leerCobroPropio("u-cami", "no-existe")).resolves.toBeNull();
    await expect(leerCobroPropio("u-cami", "roto")).resolves.toBeNull();
    await expect(leerCobroPropio("u-cami", "../users/u-cami")).resolves.toBeNull();
  });
});

describe("reservarCupoCobro", () => {
  it("abre la ventana con merge y no pisa otros contadores", async () => {
    h.fs.sembrar("rateLimits", "u-cami", { siiSync: { ventanaInicio: 5, n: 3 }, rcvUpload: { ventanaInicio: 7, n: 1 } });
    await expect(reservarCupoCobro("u-cami")).resolves.toBe(true);
    expect(h.fs.leer("rateLimits", "u-cami")).toEqual({
      siiSync: { ventanaInicio: 5, n: 3 },
      rcvUpload: { ventanaInicio: 7, n: 1 },
      crearCobro: { ventanaInicio: T0, n: 1 },
    });
    const [escritura] = h.fs.escriturasEn("rateLimits");
    expect(escritura).toMatchObject({ op: "set", merge: true, enTransaccion: true });
  });

  it("permite 20 por hora, rechaza el 21 sin escribir y reabre pasada la hora", async () => {
    for (let i = 0; i < 20; i++) await expect(reservarCupoCobro("u-cami")).resolves.toBe(true);
    const escrituras = h.fs.escriturasEn("rateLimits").length;
    vi.setSystemTime(T0 + HORA - 1);
    await expect(reservarCupoCobro("u-cami")).resolves.toBe(false);
    expect(h.fs.escriturasEn("rateLimits")).toHaveLength(escrituras);
    expect(h.fs.leer("rateLimits", "u-cami")).toEqual({ crearCobro: { ventanaInicio: T0, n: 20 } });
    vi.setSystemTime(T0 + HORA);
    await expect(reservarCupoCobro("u-cami")).resolves.toBe(true);
    expect(h.fs.leer("rateLimits", "u-cami")).toEqual({ crearCobro: { ventanaInicio: T0 + HORA, n: 1 } });
  });

  it("los cupos son por usuario", async () => {
    h.fs.sembrar("rateLimits", "u-cami", { crearCobro: { ventanaInicio: T0, n: 20 } });
    await expect(reservarCupoCobro("u-cami")).resolves.toBe(false);
    await expect(reservarCupoCobro("u-otra")).resolves.toBe(true);
  });
});

describe("depsConciliacionFirestore", () => {
  let almacen: AlmacenMock;
  let mock: MockPaymentAdapter;
  const actor = { tipo: "sistema" as const, id: "webhook-payku" };

  beforeEach(() => {
    almacen = crearAlmacenMock();
    mock = new MockPaymentAdapter(almacen);
  });

  const registrarEnProveedor = (id: string, estado: "register" | "success" = "register") => {
    mock.registrarExistente({ providerId: `mock_${id}`, referencia: (h.fs.leer("charges", id) as { referencia: string }).referencia, monto: 18_000 });
    if (estado !== "register") mock.simularPago(`mock_${id}`, estado);
  };

  describe("reservarConsulta", () => {
    it("ok devuelve el cobro y solo graba ultimoIntentoEn (backoff), en transacción", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
      const deps = depsConciliacionFirestore(mock, actor);
      const r = await deps.reservarConsulta("c1", T0, 30_000);
      expect(r).toMatchObject({ resultado: "ok", cobro: { id: "c1", providerId: "mock_c1", estado: "enviado", ultimoIntentoEn: T0 } });
      const escrituras = h.fs.escriturasEn("charges");
      expect(escrituras).toHaveLength(1);
      expect(escrituras[0]).toMatchObject({ op: "update", enTransaccion: true });
      expect(h.fs.leer("charges", "c1")).toMatchObject({ ultimoIntentoEn: T0 });
      expect(h.fs.leer("charges", "c1")).not.toHaveProperty("ultimaConsultaEn");
    });

    it("con un intento hace menos de 10 s (aunque haya fallado) no reconsulta y marca reconsultaPendiente", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { ultimoIntentoEn: T0 - 9_999 }));
      const deps = depsConciliacionFirestore(mock, actor);
      await expect(deps.reservarConsulta("c1", T0, 10_000)).resolves.toEqual({ resultado: "enfriamiento" });
      expect(h.fs.leer("charges", "c1")).toMatchObject({ reconsultaPendiente: true, ultimoIntentoEn: T0 - 9_999 });
      await expect(deps.reservarConsulta("c1", T0 + 1, 10_000)).resolves.toMatchObject({ resultado: "ok" });
    });

    it("id inválido o inexistente: sin_cobro (sin tocar Firestore con ids raros)", async () => {
      const deps = depsConciliacionFirestore(mock, actor);
      await expect(deps.reservarConsulta("a/b", T0, 30_000)).resolves.toEqual({ resultado: "sin_cobro" });
      expect(h.fs.transacciones).toBe(0);
      await expect(deps.reservarConsulta("nada", T0, 30_000)).resolves.toEqual({ resultado: "sin_cobro" });
    });

    it("un cobro de otro proveedor que el activo es sin_cobro", async () => {
      h.fs.sembrar("charges", "pk", cobro("pk", "u-cami", { provider: "payku", providerId: "trx_1" }));
      await expect(depsConciliacionFirestore(mock, actor).reservarConsulta("pk", T0, 30_000)).resolves.toEqual({ resultado: "sin_cobro" });
    });

    it("en enfriamiento con el pago en curso marca reconsultaPendiente una sola vez", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { ultimaConsultaEn: T0 - 5000 }));
      const deps = depsConciliacionFirestore(mock, actor);
      await expect(deps.reservarConsulta("c1", T0, 30_000)).resolves.toEqual({ resultado: "enfriamiento" });
      expect(h.fs.leer("charges", "c1")).toMatchObject({ reconsultaPendiente: true });
      await expect(deps.reservarConsulta("c1", T0 + 1, 30_000)).resolves.toEqual({ resultado: "enfriamiento" });
      expect(h.fs.escriturasEn("charges")).toHaveLength(1);
    });

    it("en enfriamiento con un cobro ya pagado no marca nada", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { estado: "pagado", ultimaConsultaEn: T0 - 5000 }));
      await expect(depsConciliacionFirestore(mock, actor).reservarConsulta("c1", T0, 30_000)).resolves.toEqual({ resultado: "enfriamiento" });
      expect(h.fs.commits.flat()).toHaveLength(0);
    });
  });

  describe("aplicar", () => {
    it("cobro inexistente: no escribe ni audita", async () => {
      const decidir = vi.fn();
      await expect(depsConciliacionFirestore(mock, actor).aplicar("nada", decidir)).resolves.toEqual({ cambios: null, auditoria: null });
      expect(decidir).not.toHaveBeenCalled();
      expect(h.fs.commits.flat()).toHaveLength(0);
    });

    it("decisión vacía sin consulta exitosa: no escribe nada", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
      await depsConciliacionFirestore(mock, actor).aplicar("c1", () => ({ cambios: null, auditoria: null }));
      expect(h.fs.commits.flat()).toHaveLength(0);
    });

    it("el cambio de estado y su auditoría van en el mismo lote, con cadena válida", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { reconsultaPendiente: true }));
      await depsConciliacionFirestore(mock, actor).aplicar("c1", (actual) => {
        expect(actual).toMatchObject({ id: "c1", estado: "enviado", reconsultaPendiente: true });
        return {
          cambios: { estado: "pagado", pagadoEn: T0 - 10, verificadoEn: T0 },
          auditoria: { accion: "cobro.conciliar", resultado: "ok", motivo: "pago_verificado" },
          ultimoMotivo: "pago_verificado",
          consultaExitosaEn: T0,
        };
      });
      expect(h.fs.leer("charges", "c1")).toMatchObject({
        estado: "pagado",
        pagadoEn: T0 - 10,
        verificadoEn: T0,
        ultimoMotivo: "pago_verificado",
        ultimaConsultaEn: T0,
        reconsultaPendiente: false,
        actualizadoEn: T0,
      });
      const lote = h.fs.commits.at(-1)!;
      expect(lote.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "charges"]);
      expect(auditoria()).toEqual([
        expect.objectContaining({ ownerUid: "u-cami", actor, accion: "cobro.conciliar", resultado: "ok", motivo: "pago_verificado", recurso: { coleccion: "charges", id: "c1" } }),
      ]);
      expect(cadenaValida("u-cami")).toBe(true);
    });

    it("si la transacción no confirma, ni el cambio ni la auditoría quedan", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
      h.fs.fallarProximoCommit();
      await expect(
        depsConciliacionFirestore(mock, actor).aplicar("c1", () => ({
          cambios: { estado: "pagado", verificadoEn: T0 },
          auditoria: { accion: "cobro.conciliar", resultado: "ok", motivo: "pago_verificado" },
        })),
      ).rejects.toThrow("ABORTED");
      expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "enviado" });
      expect(h.fs.docs("audit")).toEqual({});
    });
  });

  describe("camino completo con procesarNotificacionPayku", () => {
    it("aplicar dos veces el mismo pago lo audita una sola vez", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
      registrarEnProveedor("c1", "success");
      const deps = depsConciliacionFirestore(mock, actor);
      const primera = await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      expect(primera).toMatchObject({ tipo: "procesado", decision: { cambios: { estado: "pagado" } } });
      vi.setSystemTime(T0 + 31_000);
      const segunda = await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      expect(segunda).toMatchObject({ tipo: "procesado", decision: { cambios: null, auditoria: null } });

      expect(auditoria().map((e) => e.motivo)).toEqual(["pago_simulado_demo"]);
      expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "pagado", ultimaConsultaEn: T0 + 31_000 });
      expect(cadenaValida("u-cami")).toBe(true);
    });

    it("caída de Payku: llamadas repetidas dentro de 10 s no llegan al proveedor", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami")); // no está en el almacén: la consulta falla
      const espia = vi.spyOn(mock, "consultarCobro");
      const deps = depsConciliacionFirestore(mock, actor);
      await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      await Promise.all([procesarNotificacionPayku({ cobroId: "c1" }, deps), procesarNotificacionPayku({ cobroId: "c1" }, deps)]);
      expect(espia).toHaveBeenCalledTimes(1);
      expect(h.fs.leer("charges", "c1")).toMatchObject({ reconsultaPendiente: true });
      vi.setSystemTime(T0 + 10_000);
      await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      expect(espia).toHaveBeenCalledTimes(2);
    });

    it("una consulta fallida se audita una vez y no avanza el enfriamiento", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami")); // no está en el almacén del mock
      const deps = depsConciliacionFirestore(mock, actor);
      await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      expect(auditoria().map((e) => [e.resultado, e.motivo])).toEqual([["error", "consulta_proveedor_fallida"]]);
      const guardado = h.fs.leer("charges", "c1")!;
      expect(guardado.ultimoMotivo).toBe("consulta_proveedor_fallida");
      expect(guardado).not.toHaveProperty("ultimaConsultaEn");
    });

    it("pago doble: cobro pagado por PayOut que el proveedor confirma por PayIn → alerta visible para quien cobra, sin cambiar el estado", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { estado: "pagado", ultimoMotivo: "pagado_por_payout" }));
      registrarEnProveedor("c1", "success");
      const deps = depsConciliacionFirestore(mock, actor);
      await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      expect(h.fs.leer("charges", "c1")).toMatchObject({ estado: "pagado", ultimoMotivo: "posible_pago_doble" });
      const alertas = Object.values(h.fs.docs("alerts"));
      expect(alertas).toEqual([expect.objectContaining({ ownerUid: "u-cami", tipo: "posible_pago_doble", estado: "abierta", severidad: "alta" })]);
      expect(auditoria().map((e) => [e.accion, e.resultado, e.motivo])).toEqual([["cobro.alerta", "error", "posible_pago_doble;reembolso=propuesto"]]);
      expect(cadenaValida("u-cami")).toBe(true);
      // Repetir (pasado el enfriamiento) no duplica la alerta ni la auditoría.
      vi.setSystemTime(T0 + 60_000);
      await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      expect(Object.keys(h.fs.docs("alerts"))).toHaveLength(1);
      expect(auditoria()).toHaveLength(1);
    });

    it("T-44d (M1): las alertas de quien cobra y de la pyme que pagó se crean en la MISMA transacción que la auditoría", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { estado: "pagado", ultimoMotivo: "pagado_por_payout" }));
      h.fs.sembrar("payouts", "pp-c1", payout("c1", { estado: "success", monto: 18_000 }));
      registrarEnProveedor("c1", "success");
      await procesarNotificacionPayku({ cobroId: "c1" }, depsConciliacionFirestore(mock, actor));

      const lote = h.fs.commits.at(-1)!;
      expect(lote.filter((w) => w.col === "alerts").map((w) => [w.op, w.id]).sort()).toEqual(
        [
          ["create", idAlertaPagoDoble("u-cami", "c1")],
          ["create", idAlertaPagoDoble("u-rodrigo", "pp-c1")],
        ].sort(),
      );
      expect(lote.some((w) => w.col === "audit")).toBe(true);
      expect(h.fs.leer("alerts", idAlertaPagoDoble("u-cami", "c1"))).toMatchObject({ ownerUid: "u-cami", resumen: resumenPagoDoble("payin", 18_000) });
      expect(h.fs.leer("alerts", idAlertaPagoDoble("u-rodrigo", "pp-c1"))).toMatchObject({
        ownerUid: "u-rodrigo",
        tipo: "posible_pago_doble",
        estado: "abierta",
        severidad: "alta",
        resumen: resumenPagoDoble("payin_pagador", 18_000),
      });
      expect(resumenPagoDoble("payin_pagador", 300_000).length).toBeLessThanOrEqual(300);
      expect(cadenaValida("u-cami")).toBe(true);
    });

    it("T-44d (M1): si la transacción no confirma, no queda ni la auditoría ni la alerta; el reintento crea las dos", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { estado: "pagado", ultimoMotivo: "pagado_por_payout" }));
      registrarEnProveedor("c1", "success");
      const deps = depsConciliacionFirestore(mock, actor);
      const reservar = deps.reservarConsulta.bind(deps);
      // La reserva confirma; la transacción de `aplicar` cae.
      deps.reservarConsulta = async (...a) => {
        const r = await reservar(...a);
        h.fs.fallarProximoCommit();
        return r;
      };
      await expect(procesarNotificacionPayku({ cobroId: "c1" }, deps)).rejects.toThrow("ABORTED");
      expect(h.fs.docs("alerts")).toEqual({});
      expect(h.fs.docs("audit")).toEqual({});
      expect(h.fs.leer("charges", "c1")).toMatchObject({ ultimoMotivo: "pagado_por_payout" });

      deps.reservarConsulta = reservar;
      vi.setSystemTime(T0 + 60_000);
      await procesarNotificacionPayku({ cobroId: "c1" }, deps);
      expect(Object.keys(h.fs.docs("alerts"))).toEqual([idAlertaPagoDoble("u-cami", "c1")]);
      expect(auditoria().map((e) => e.motivo)).toEqual(["posible_pago_doble;reembolso=propuesto"]);
    });

    it("T-44d (M1): un cobro que quedó en posible_pago_doble sin alerta (antes de T-44d) la recupera sin re-auditar; la de la pyme no se duplica", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { estado: "pagado", ultimoMotivo: "posible_pago_doble" }));
      h.fs.sembrar("payouts", "pp-c1", payout("c1", { estado: "success" }));
      // La alerta de la pyme ya la había creado `payouts/estados.ts` (mismo id).
      h.fs.sembrar("alerts", idAlertaPagoDoble("u-rodrigo", "pp-c1"), { id: idAlertaPagoDoble("u-rodrigo", "pp-c1"), ownerUid: "u-rodrigo", marca: "previa" });
      registrarEnProveedor("c1", "success");
      await procesarNotificacionPayku({ cobroId: "c1" }, depsConciliacionFirestore(mock, actor));
      expect(Object.keys(h.fs.docs("alerts")).sort()).toEqual([idAlertaPagoDoble("u-cami", "c1"), idAlertaPagoDoble("u-rodrigo", "pp-c1")].sort());
      expect(h.fs.leer("alerts", idAlertaPagoDoble("u-rodrigo", "pp-c1"))).toMatchObject({ marca: "previa" });
      expect(auditoria()).toEqual([]);
    });

    it("T-44d (M1): un payout ilegible o de otro cobro no genera alerta para nadie más que quien cobra", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami", { estado: "pagado", ultimoMotivo: "pagado_por_payout" }));
      h.fs.sembrar("payouts", "pp-c1", payout("c1", { chargeId: "otro" }));
      registrarEnProveedor("c1", "success");
      await procesarNotificacionPayku({ cobroId: "c1" }, depsConciliacionFirestore(mock, actor));
      expect(Object.keys(h.fs.docs("alerts"))).toEqual([idAlertaPagoDoble("u-cami", "c1")]);
    });

    it("expone el proveedor, delega la consulta y usa el reloj", async () => {
      h.fs.sembrar("charges", "c1", cobro("c1", "u-cami"));
      registrarEnProveedor("c1");
      const deps = depsConciliacionFirestore(mock, actor);
      expect(deps.proveedor).toBe("mock");
      expect(deps.ahora()).toBe(T0);
      await expect(deps.consultar("mock_c1")).resolves.toMatchObject({ estado: "register", monto: 18_000 });
    });
  });
});

afterEach(() => vi.restoreAllMocks());
