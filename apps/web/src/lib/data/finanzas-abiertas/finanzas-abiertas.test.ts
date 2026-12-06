/**
 * Tests de la capa de servidor de finanzas abiertas (T-40e): Server Actions
 * (otorgar, rechazar, revocar), consultas (listar, resumen) y el verificador
 * del proveedor. Firestore en memoria con auditoría REAL (hash encadenado);
 * solo se reemplazan sesión, Admin SDK y `next/cache`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { ConsentimientoInvalidoError, type AuditEvent, type Consent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  /** Si se asigna, `firestoreAdmin()` devuelve esto en vez de `fs.db` (para simular carreras). */
  db: null as unknown,
  sesion: { uid: "u-camila", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
  refresh: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.db ?? h.fs.db }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));

const { otorgarConsentimiento, rechazarConsentimiento, revocarConsentimiento, verMisDatos } = await import("./acciones");
const { listarConsentimientos, obtenerResumenCuentas } = await import("./consentimientos");
const { proveedorFinanzasAbiertas } = await import("./proveedor");
const { FINALIDADES, FINALIDAD_SOLICITUD_RECHAZADA, INSTITUCION_MOCK } = await import("./catalogo");

const YO = "u-camila";
const OTRA = "u-otra";
// 15:00 UTC = 12:00 en Santiago (UTC-3 en verano): "hoy" es 2026-12-05.
const AHORA = new Date("2026-12-05T15:00:00Z");
const HOY = "2026-12-05";
const T0 = AHORA.getTime() - 86_400_000;
const ID_OF = /^of-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Id válido de consentimiento (of- + UUID) a partir de un número. */
const idOf = (n: number) => `of-00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function consent(id: string, sobre: Partial<Consent> = {}): Consent {
  return {
    id,
    ownerUid: YO,
    creadoEn: T0,
    actualizadoEn: T0,
    tipo: "open_finance",
    institucion: INSTITUCION_MOCK,
    finalidad: FINALIDADES.conciliar,
    datos: ["saldos", "transacciones", "titular"],
    vigenteHasta: "2027-03-05",
    estado: "autorizado",
    otorgadoEn: T0,
    ...sobre,
  };
}

const sembrar = (c: Consent) => h.fs.sembrar("consents", c.id, c);
const eventos = () => (Object.values(h.fs.docs("audit")) as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));
function cadenaValida(uid = YO) {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string } | undefined;
  return verificarCadena(eventos().filter((e) => e.ownerUid === uid), { cabezaEsperada: cabeza?.hash }).ok;
}
const consentimientosCreados = () => Object.values(h.fs.docs("consents")) as Consent[];

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AHORA);
});
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  h.fs = crearFirestoreMemoria();
  h.db = null;
  h.sesion = { uid: YO, roles: ["freelancer"] };
  h.refresh.mockClear();
});

describe("sin sesión", () => {
  beforeEach(() => {
    sembrar(consent(idOf(1)));
    h.sesion = null;
  });

  it("todas las acciones y consultas rechazan y no escriben nada", async () => {
    const entrada = { alcances: ["saldos"], finalidad: "conciliar", vigencia: "3m" };
    await expect(otorgarConsentimiento(entrada)).rejects.toThrow("NEXT_REDIRECT");
    await expect(rechazarConsentimiento({})).rejects.toThrow("NEXT_REDIRECT");
    await expect(revocarConsentimiento(idOf(1))).rejects.toThrow("NEXT_REDIRECT");
    await expect(listarConsentimientos(YO)).rejects.toThrow("NEXT_REDIRECT");
    await expect(obtenerResumenCuentas(YO, idOf(1))).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("las consultas rechazan un uid que no es el de la sesión", async () => {
    h.sesion = { uid: YO, roles: [] };
    await expect(listarConsentimientos(OTRA)).rejects.toThrow("No autorizado");
    await expect(obtenerResumenCuentas(OTRA, idOf(1))).rejects.toThrow("No autorizado");
  });
});

describe("otorgarConsentimiento", () => {
  it("crea consents/of-<uuid> con alcance y vigencia elegidos y su auditoría en el MISMO lote", async () => {
    const r = await otorgarConsentimiento({ alcances: ["saldos", "titular"], finalidad: "explicar", vigencia: "3m" });
    expect(r.ok).toBe(true);

    const [c] = consentimientosCreados();
    expect(c!.id).toMatch(ID_OF);
    expect(c).toMatchObject({
      ownerUid: YO,
      tipo: "open_finance",
      institucion: INSTITUCION_MOCK,
      finalidad: FINALIDADES.explicar,
      datos: ["saldos", "titular"],
      vigenteHasta: "2027-03-05",
      estado: "autorizado",
      otorgadoEn: AHORA.getTime(),
      creadoEn: AHORA.getTime(),
    });

    expect(h.fs.commits).toHaveLength(1);
    const lote = h.fs.commits[0]!;
    expect(lote.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "consents"]);
    expect(lote.find((w) => w.col === "consents")).toMatchObject({ op: "create", id: c!.id, enTransaccion: true });

    const [ev] = eventos();
    expect(ev).toMatchObject({
      ownerUid: YO,
      accion: "consentimiento.otorgar",
      recurso: { coleccion: "consents", id: c!.id },
      resultado: "ok",
      motivo: "alcances=saldos,titular;vigencia=3m;finalidad=explicar",
    });
    expect(cadenaValida()).toBe(true);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("la vigencia elegida fija vigenteHasta (7d, un_uso y 36m)", async () => {
    for (const vigencia of ["7d", "un_uso", "36m"] as const) {
      await otorgarConsentimiento({ alcances: ["saldos"], finalidad: "conciliar", vigencia });
    }
    const hasta = consentimientosCreados()
      .map((c) => c.vigenteHasta)
      .sort();
    expect(hasta).toEqual([HOY, "2026-12-12", "2029-12-05"]);
    expect(cadenaValida()).toBe(true);
  });

  it("deduplica alcances repetidos", async () => {
    await otorgarConsentimiento({ alcances: ["saldos", "saldos"], finalidad: "conciliar", vigencia: "1m" });
    expect(consentimientosCreados()[0]!.datos).toEqual(["saldos"]);
  });

  it("nada premarcado: rechaza un alcance vacío sin escribir", async () => {
    const r = await otorgarConsentimiento({ alcances: [], finalidad: "conciliar", vigencia: "3m" });
    expect(r).toMatchObject({ ok: false, errores: { alcances: expect.any(String) } });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("rechaza entradas incompletas o fuera del catálogo, con error por campo", async () => {
    const r = await otorgarConsentimiento({ alcances: ["saldos", "clave_bancaria"], finalidad: "vender", vigencia: "99m" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errores ?? {}).sort()).toEqual(["alcances", "finalidad", "vigencia"]);
    await expect(otorgarConsentimiento(null)).resolves.toMatchObject({ ok: false });
    await expect(otorgarConsentimiento({ alcances: ["saldos", "transacciones", "titular", "saldos"], finalidad: "conciliar", vigencia: "3m" })).resolves.toMatchObject({ ok: false });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("rechaza claves extra (p. ej. ownerUid o estado inyectados)", async () => {
    const r = await otorgarConsentimiento({ alcances: ["saldos"], finalidad: "conciliar", vigencia: "3m", ownerUid: OTRA, estado: "pendiente" });
    expect(r.ok).toBe(false);
    await expect(
      otorgarConsentimiento({ alcances: ["saldos"], finalidad: "conciliar", vigencia: "3m", vigenteHasta: "2099-01-01" }),
    ).resolves.toMatchObject({ ok: false });
    expect(h.fs.commits.flat()).toHaveLength(0);
    expect(consentimientosCreados()).toHaveLength(0);
  });

  it("acepta claves conocidas con valor undefined (lo que envía el formulario sin elegir)", async () => {
    await expect(otorgarConsentimiento({ alcances: ["saldos"], finalidad: undefined, vigencia: undefined })).resolves.toMatchObject({
      ok: false,
      errores: { finalidad: expect.any(String), vigencia: expect.any(String) },
    });
  });

  it("si la transacción no confirma, no queda ni el consentimiento ni la auditoría", async () => {
    h.fs.fallarProximoCommit();
    await expect(otorgarConsentimiento({ alcances: ["saldos"], finalidad: "conciliar", vigencia: "3m" })).rejects.toThrow("ABORTED");
    expect(h.fs.docs("consents")).toEqual({});
    expect(h.fs.docs("audit")).toEqual({});
  });
});

describe("rechazarConsentimiento", () => {
  it("sin elegir nada registra un rechazado con todos los alcances y su auditoría", async () => {
    const r = await rechazarConsentimiento(undefined);
    expect(r.ok).toBe(true);
    const [c] = consentimientosCreados();
    expect(c!.id).toMatch(ID_OF);
    expect(c).toMatchObject({
      estado: "rechazado",
      finalidad: FINALIDAD_SOLICITUD_RECHAZADA,
      datos: ["saldos", "transacciones", "titular"],
      vigenteHasta: HOY,
    });
    expect(c!.otorgadoEn).toBeUndefined();
    expect(h.fs.commits).toHaveLength(1);
    expect(h.fs.commits[0]!.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "consents"]);
    expect(eventos()[0]!.accion).toBe("consentimiento.rechazar");
    expect(cadenaValida()).toBe(true);
  });

  it("guarda la finalidad y los alcances que vio la persona", async () => {
    await rechazarConsentimiento({ alcances: ["titular", "titular"], finalidad: "flujo_caja" });
    expect(consentimientosCreados()[0]).toMatchObject({ datos: ["titular"], finalidad: FINALIDADES.flujo_caja });
  });

  it("entrada inválida o con claves extra: no escribe", async () => {
    await expect(rechazarConsentimiento({ finalidad: "otra" })).resolves.toMatchObject({ ok: false });
    await expect(rechazarConsentimiento({ ownerUid: OTRA })).resolves.toMatchObject({ ok: false });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("un rechazado no da acceso a datos", async () => {
    await rechazarConsentimiento({});
    const [c] = consentimientosCreados();
    await expect(obtenerResumenCuentas(YO, c!.id)).resolves.toEqual({ ok: false, motivo: "inexistente" });
  });
});

describe("revocarConsentimiento", () => {
  it("pasa a revocado con su auditoría en el mismo lote y corta el acceso", async () => {
    await otorgarConsentimiento({ alcances: ["saldos", "transacciones"], finalidad: "conciliar", vigencia: "6m" });
    const [c] = consentimientosCreados();
    await expect(obtenerResumenCuentas(YO, c!.id)).resolves.toMatchObject({ ok: true });

    vi.setSystemTime(AHORA.getTime() + 60_000);
    const r = await revocarConsentimiento(c!.id);
    vi.setSystemTime(AHORA);
    expect(r.ok).toBe(true);
    expect(h.fs.leer("consents", c!.id)).toMatchObject({ estado: "revocado", revocadoEn: AHORA.getTime() + 60_000 });
    const lote = h.fs.commits.at(-1)!;
    expect(lote.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "consents"]);
    expect(eventos().map((e) => e.accion)).toEqual(["consentimiento.otorgar", "consentimiento.usar", "consentimiento.revocar"]);
    expect(cadenaValida()).toBe(true);

    await expect(obtenerResumenCuentas(YO, c!.id)).resolves.toEqual({ ok: false, motivo: "revocado" });
  });

  it("revocar dos veces: la segunda no escribe", async () => {
    sembrar(consent(idOf(1)));
    await revocarConsentimiento(idOf(1));
    const escritas = h.fs.commits.flat().length;
    await expect(revocarConsentimiento(idOf(1))).resolves.toEqual({ ok: false, mensaje: "Ese consentimiento ya no está activo." });
    expect(h.fs.commits.flat()).toHaveLength(escritas);
  });

  it("un pendiente también se puede revocar", async () => {
    sembrar(consent(idOf(2), { estado: "pendiente" }));
    await expect(revocarConsentimiento(idOf(2))).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ["ajeno", idOf(9)],
    ["inexistente", idOf(404)],
    ["de otro tipo", idOf(10)],
    ["con /", "of-x/../y"],
    ["..", ".."],
    ["id del seed", "consent-camila-banco"],
    ["no string", 42],
    ["UUID en mayúsculas", "of-00000000-0000-4000-8000-00000000000A"],
  ])("rechaza un consentimiento %s sin escribir", async (_caso, id) => {
    sembrar(consent(idOf(9), { ownerUid: OTRA }));
    sembrar(consent(idOf(10), { tipo: "geolocalizacion" }));
    h.fs.sembrar("consents", "consent-camila-banco", consent("consent-camila-banco"));
    const r = await revocarConsentimiento(id);
    expect(r).toEqual({ ok: false, mensaje: "No encontramos ese consentimiento." });
    expect(h.fs.commits.flat()).toHaveLength(0);
    expect(h.fs.leer("consents", idOf(9))).toMatchObject({ estado: "autorizado" });
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

/** Envuelve `firestoreAdmin()` para interceptar lecturas sueltas `consents/{id}.get()` (las del proveedor). */
function interceptarLecturasProveedor(antesDeLeer: (id: string, n: number) => void) {
  const real = h.fs.db;
  let n = 0;
  h.db = {
    ...real,
    collection: (nombre: string) => {
      const col = real.collection(nombre);
      return {
        ...col,
        doc: (id: string) => {
          const ref = col.doc(id);
          return {
            ...ref,
            get: async () => {
              if (nombre === "consents") antesDeLeer(id, ++n);
              return ref.get();
            },
          };
        },
      };
    },
  };
}

describe("obtenerResumenCuentas", () => {
  it("vigente: trae solo lo que cubren sus alcances, movimientos de 30 días del más nuevo al más antiguo", async () => {
    sembrar(consent(idOf(1), { datos: ["saldos", "transacciones"] }));
    const r = await obtenerResumenCuentas(YO, idOf(1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r).toMatchObject({ desde: "2026-11-05", hasta: HOY, titular: null, consumido: false });
    expect(r.saldos!.length).toBeGreaterThan(0);
    const fechas = r.movimientos!.map((m) => m.fecha);
    expect(fechas).toEqual([...fechas].sort().reverse());
    expect(fechas.every((f) => f >= "2026-11-05" && f <= HOY)).toBe(true);
    // Un consentimiento con plazo no cambia, pero el acceso queda auditado.
    expect(h.fs.leer("consents", idOf(1))).toMatchObject({ estado: "autorizado" });
  });

  it("cada acceso (con cualquier vigencia) registra consentimiento.usar con solo códigos, en su propio lote", async () => {
    sembrar(consent(idOf(1), { datos: ["saldos", "transacciones"] }));
    await obtenerResumenCuentas(YO, idOf(1));
    await obtenerResumenCuentas(YO, idOf(1));
    const usos = eventos().filter((e) => e.accion === "consentimiento.usar");
    expect(usos).toHaveLength(2);
    expect(usos[0]).toMatchObject({
      ownerUid: YO,
      actor: { tipo: "usuario", id: YO },
      recurso: { coleccion: "consents", id: idOf(1) },
      resultado: "ok",
      motivo: "alcances=saldos,transacciones;vigencia=plazo",
    });
    // Solo audit + auditHeads: el consentimiento con plazo no se toca.
    for (const lote of h.fs.commits.filter((l) => l.length > 0)) {
      expect(lote.map((w) => w.col).sort()).toEqual(["audit", "auditHeads"]);
      expect(lote.every((w) => w.enTransaccion)).toBe(true);
    }
    expect(cadenaValida()).toBe(true);
  });

  it("solo titular: saldos y movimientos quedan en null", async () => {
    sembrar(consent(idOf(1), { datos: ["titular"] }));
    const r = await obtenerResumenCuentas(YO, idOf(1));
    expect(r).toMatchObject({ ok: true, saldos: null, movimientos: null, titular: expect.any(Object) });
    expect(eventos()[0]!.motivo).toBe("alcances=titular;vigencia=plazo");
  });

  it("expirado por fecha (aunque diga autorizado) o por estado: no hay acceso ni auditoría de uso", async () => {
    sembrar(consent(idOf(1), { vigenteHasta: "2026-12-04" }));
    sembrar(consent(idOf(2), { estado: "expirado" }));
    await expect(obtenerResumenCuentas(YO, idOf(1))).resolves.toEqual({ ok: false, motivo: "expirado" });
    await expect(obtenerResumenCuentas(YO, idOf(2))).resolves.toEqual({ ok: false, motivo: "expirado" });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("vale hasta el último día inclusive, en hora de Santiago", async () => {
    sembrar(consent(idOf(1), { vigenteHasta: HOY, otorgadoEn: undefined }));
    // 02:59 UTC del 6 = 23:59 del 5 en Santiago: todavía vale.
    vi.setSystemTime(new Date("2026-12-06T02:59:00Z"));
    await expect(obtenerResumenCuentas(YO, idOf(1))).resolves.toMatchObject({ ok: true });
    vi.setSystemTime(new Date("2026-12-06T03:00:00Z"));
    await expect(obtenerResumenCuentas(YO, idOf(1))).resolves.toEqual({ ok: false, motivo: "expirado" });
    vi.setSystemTime(AHORA);
  });

  it("ajeno, inexistente, de otro tipo, pendiente o id inválido: inexistente (sin revelar nada)", async () => {
    sembrar(consent(idOf(1), { ownerUid: OTRA }));
    sembrar(consent(idOf(2), { tipo: "cartola_subida" }));
    sembrar(consent(idOf(3), { estado: "pendiente" }));
    for (const id of [idOf(1), idOf(2), idOf(3), idOf(404), "../users/u-camila", ""]) {
      await expect(obtenerResumenCuentas(YO, id)).resolves.toEqual({ ok: false, motivo: "inexistente" });
    }
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("alcances que el proveedor no entrega: motivo alcance, sin auditoría de uso", async () => {
    sembrar(consent(idOf(1), { datos: ["geolocalizacion"] }));
    await expect(obtenerResumenCuentas(YO, idOf(1))).resolves.toEqual({ ok: false, motivo: "alcance" });
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("si lo revocan entre la transacción y el proveedor, responde revocado (el proveedor relee la fuente de verdad)", async () => {
    sembrar(consent(idOf(1)));
    interceptarLecturasProveedor((id, n) => {
      if (n === 1) h.fs.sembrar("consents", id, consent(id, { estado: "revocado" }));
    });
    await expect(obtenerResumenCuentas(YO, idOf(1))).resolves.toEqual({ ok: false, motivo: "revocado" });
  });

  it("errores que no son de consentimiento se propagan", async () => {
    sembrar(consent(idOf(1)));
    interceptarLecturasProveedor(() => {
      throw new Error("UNAVAILABLE");
    });
    await expect(obtenerResumenCuentas(YO, idOf(1))).rejects.toThrow("UNAVAILABLE");
  });

  it("si la transacción no confirma, no entrega datos ni deja auditoría", async () => {
    sembrar(consent(idOf(1)));
    let lecturasProveedor = 0;
    interceptarLecturasProveedor(() => void lecturasProveedor++);
    h.fs.fallarProximoCommit();
    await expect(obtenerResumenCuentas(YO, idOf(1))).rejects.toThrow("ABORTED");
    expect(lecturasProveedor).toBe(0);
    expect(h.fs.docs("audit")).toEqual({});
  });
});

describe("verMisDatos (Server Action)", () => {
  it("sin sesión redirige y no lee ni audita", async () => {
    sembrar(consent(idOf(1)));
    h.sesion = null;
    await expect(verMisDatos(idOf(1))).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("id inválido: inexistente sin escribir", async () => {
    for (const id of ["../audit/x", 42, null, "consent-camila-banco"]) {
      await expect(verMisDatos(id)).resolves.toEqual({ ok: false, motivo: "inexistente" });
    }
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("con plazo: entrega datos, audita y no refresca la página", async () => {
    sembrar(consent(idOf(1)));
    await expect(verMisDatos(idOf(1))).resolves.toMatchObject({ ok: true, consumido: false });
    expect(eventos().map((e) => e.accion)).toEqual(["consentimiento.usar"]);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("un solo uso: lo consume y refresca el panel", async () => {
    sembrar(consent(idOf(1), { vigenteHasta: HOY, otorgadoEn: AHORA.getTime() - 3_600_000 }));
    await expect(verMisDatos(idOf(1))).resolves.toMatchObject({ ok: true, consumido: true });
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("un_uso", () => {
  it("se consume en la transacción ANTES de pedir datos; la segunda lectura recibe expirado sin escribir", async () => {
    await otorgarConsentimiento({ alcances: ["saldos"], finalidad: "conciliar", vigencia: "un_uso" });
    const [c] = consentimientosCreados();
    expect(c!.vigenteHasta).toBe(HOY);

    const primera = await obtenerResumenCuentas(YO, c!.id);
    expect(primera).toMatchObject({ ok: true, consumido: true });
    if (primera.ok) expect(primera.saldos!.length).toBeGreaterThan(0);
    expect(h.fs.leer("consents", c!.id)).toMatchObject({ estado: "expirado" });
    const lote = h.fs.commits.at(-1)!;
    expect(lote.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "consents"]);
    expect(eventos().map((e) => e.accion)).toEqual(["consentimiento.otorgar", "consentimiento.usar"]);
    expect(eventos()[1]).toMatchObject({ motivo: "alcances=saldos;vigencia=un_uso", recurso: { id: c!.id } });

    const escritas = h.fs.commits.flat().length;
    await expect(obtenerResumenCuentas(YO, c!.id)).resolves.toEqual({ ok: false, motivo: "expirado" });
    expect(h.fs.commits.flat()).toHaveLength(escritas);
    expect(eventos().filter((e) => e.accion === "consentimiento.usar")).toHaveLength(1);
    expect(cadenaValida()).toBe(true);
  });

  it("el proveedor no relee Firestore para el acceso consumido (allí ya figura expirado)", async () => {
    sembrar(consent(idOf(1), { datos: ["saldos", "transacciones"], vigenteHasta: HOY, otorgadoEn: AHORA.getTime() - 3_600_000 }));
    let lecturasProveedor = 0;
    interceptarLecturasProveedor(() => void lecturasProveedor++);
    await expect(obtenerResumenCuentas(YO, idOf(1))).resolves.toMatchObject({ ok: true, consumido: true });
    expect(lecturasProveedor).toBe(0);
  });

  it("si otra solicitud lo consumió primero, esta recibe expirado, sin datos ni segundo uso", async () => {
    sembrar(consent(idOf(1), { datos: ["saldos"], vigenteHasta: HOY, otorgadoEn: AHORA.getTime() - 3_600_000 }));
    const real = h.fs.db;
    // Simula la serialización de Firestore: la otra transacción confirmó antes y esta relee.
    h.db = {
      ...real,
      runTransaction: (fn: Parameters<typeof real.runTransaction>[0]) => {
        h.fs.sembrar("consents", idOf(1), consent(idOf(1), { datos: ["saldos"], vigenteHasta: HOY, estado: "expirado" }));
        return real.runTransaction(fn);
      },
    };
    await expect(obtenerResumenCuentas(YO, idOf(1))).resolves.toEqual({ ok: false, motivo: "expirado" });
    expect(h.fs.commits.flat()).toHaveLength(0);
    expect(h.fs.docs("audit")).toEqual({});
  });
});

describe("listarConsentimientos", () => {
  beforeEach(() => {
    // 60 propios: 0 y 1 (los más antiguos) siguen autorizados; 30 autorizado dentro de los 50
    // recientes (no debe duplicarse); 40 autorizado pero vencido; el resto revocado.
    for (let i = 0; i < 60; i++) {
      const estado = i === 0 || i === 1 || i === 30 || i === 40 ? "autorizado" : i === 2 ? "pendiente" : "revocado";
      sembrar(consent(idOf(i), { creadoEn: T0 - (60 - i) * 1000, estado, vigenteHasta: i === 40 ? "2026-12-01" : "2027-03-05" }));
    }
    sembrar(consent(idOf(100), { ownerUid: OTRA, creadoEn: T0 }));
    sembrar(consent(idOf(101), { tipo: "ia_procesamiento", creadoEn: T0 }));
    // Inválido (sin campos obligatorios) y activo: aparece en la consulta de activos y se descarta.
    h.fs.sembrar("consents", idOf(102), { id: idOf(102), ownerUid: YO, tipo: "open_finance", estado: "autorizado", creadoEn: T0 - 999_000 });
  });

  it("50 del historial + los activos más antiguos, sin duplicados, del más nuevo al más antiguo, solo del dueño", async () => {
    const lista = await listarConsentimientos(YO);
    const ids = lista.map((c) => c.id);
    // 50 recientes (10..59) + activos más antiguos (0, 1, 2).
    expect(lista).toHaveLength(53);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(idOf(0));
    expect(ids).toContain(idOf(1));
    expect(ids).toContain(idOf(2));
    expect(ids).not.toContain(idOf(5));
    expect(ids.slice(0, 50)).toEqual(Array.from({ length: 50 }, (_, k) => idOf(59 - k)));
    const creados = lista.map((c) => c.creadoEn);
    expect(creados).toEqual([...creados].sort((a, b) => b - a));
    expect(lista.every((c) => c.ownerUid === YO && c.tipo === "open_finance")).toBe(true);
    expect(ids).not.toContain(idOf(100));
    expect(ids).not.toContain(idOf(101));
    expect(ids).not.toContain(idOf(102));
    expect(h.fs.commits.flat()).toHaveLength(0);
  });

  it("estadoVisible: un autorizado vencido se muestra expirado", async () => {
    const lista = await listarConsentimientos(YO);
    const porId = new Map(lista.map((c) => [c.id, c]));
    expect(porId.get(idOf(40))).toMatchObject({ estado: "autorizado", estadoVisible: "expirado" });
    expect(porId.get(idOf(30))!.estadoVisible).toBe("autorizado");
    expect(porId.get(idOf(59))!.estadoVisible).toBe("revocado");
  });

  it("otra persona no ve los míos", async () => {
    h.sesion = { uid: OTRA, roles: [] };
    const lista = await listarConsentimientos(OTRA);
    expect(lista.map((c) => c.id)).toEqual([idOf(100)]);
  });
});

describe("proveedorFinanzasAbiertas (verificador por uid)", () => {
  async function codigo(p: Promise<unknown>) {
    try {
      await p;
    } catch (e) {
      if (e instanceof ConsentimientoInvalidoError) return e.codigo;
      throw e;
    }
    return "ok";
  }

  it("con un consentimiento propio y vigente entrega datos", async () => {
    sembrar(consent(idOf(1)));
    await expect(proveedorFinanzasAbiertas(YO).obtenerSaldos(idOf(1))).resolves.not.toHaveLength(0);
  });

  it("devuelve null (inexistente) si el ownerUid no calza", async () => {
    sembrar(consent(idOf(1)));
    expect(await codigo(proveedorFinanzasAbiertas(OTRA).obtenerSaldos(idOf(1)))).toBe("inexistente");
  });

  it("devuelve null (inexistente) si el tipo no es open_finance", async () => {
    sembrar(consent(idOf(1), { tipo: "sii_archivo" }));
    expect(await codigo(proveedorFinanzasAbiertas(YO).obtenerTitular(idOf(1)))).toBe("inexistente");
  });

  it("id inválido, documento inexistente o corrupto: inexistente", async () => {
    h.fs.sembrar("consents", idOf(3), { ownerUid: YO, tipo: "open_finance" });
    const p = proveedorFinanzasAbiertas(YO);
    expect(await codigo(p.obtenerSaldos("consents/../x"))).toBe("inexistente");
    expect(await codigo(p.obtenerSaldos(idOf(2)))).toBe("inexistente");
    expect(await codigo(p.obtenerSaldos(idOf(3)))).toBe("inexistente");
  });

  it("refleja estado y alcances de Firestore", async () => {
    sembrar(consent(idOf(1), { estado: "revocado" }));
    sembrar(consent(idOf(2), { datos: ["saldos"] }));
    const p = proveedorFinanzasAbiertas(YO);
    expect(await codigo(p.obtenerSaldos(idOf(1)))).toBe("revocado");
    expect(await codigo(p.obtenerTitular(idOf(2)))).toBe("alcance");
  });
});
