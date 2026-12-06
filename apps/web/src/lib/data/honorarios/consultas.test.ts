/**
 * Tests de las lecturas de honorarios (patrón DAL) con Firestore en memoria.
 * Cada consulta exige la sesión del dueño, filtra por `ownerUid`, descarta
 * documentos inválidos y nunca entrega campos sellados de las contrapartes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-diego", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
}));

vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login" });
    return h.sesion;
  },
}));

const { listarAcuerdos, obtenerAcuerdo, listarRegistros, listarRegistrosDelUsuario, listarContrapartes } = await import("./consultas");

const YO = "u-diego";
const OTRA = "u-otra";
const T0 = 1_780_000_000_000;
const SELLADO = { v: 1, ct: "Y3Q=", iv: "aXY=", tag: "dGFn", wrappedDek: "ZGVr", kmsKeyVersion: "1" };

const base = (id: string, ownerUid: string, creadoEn = T0) => ({ id, ownerUid, creadoEn, actualizadoEn: creadoEn });

function acuerdo(id: string, ownerUid: string, creadoEn = T0) {
  return {
    ...base(id, ownerUid, creadoEn),
    freelancerUid: ownerUid,
    clienteId: "cp-austral",
    servicio: "Desarrollo web",
    tarifa: { unidad: "dia", monto: 85_000 },
    periodo: { desde: "2026-09-01", hasta: "2026-12-31" },
    diasHabilesSolamente: true,
    permiteMedioDia: true,
    permiteHorasExtra: false,
    clienteRetiene: true,
    requiereBte: false,
    estado: "activo",
    origen: "manual",
  };
}

function registro(id: string, ownerUid: string, agreementId: string, fecha: string, creadoEn = T0) {
  return { ...base(id, ownerUid, creadoEn), agreementId, fecha, cantidad: 1, estado: "registrado" };
}

function contraparte(id: string, ownerUid: string, nombre: string, tipo: string, extra: Record<string, unknown> = {}) {
  return { ...base(id, ownerUid), nombre, tipo, retieneHonorarios: tipo === "pyme", ...extra };
}

beforeEach(() => {
  h.sesion = { uid: YO, roles: ["freelancer"] };
  h.fs = crearFirestoreMemoria({
    agreements: {
      "agr-viejo": acuerdo("agr-viejo", YO, T0 - 1000),
      "agr-nuevo": acuerdo("agr-nuevo", YO, T0 + 1000),
      "agr-ajeno": acuerdo("agr-ajeno", OTRA),
      "agr-roto": { ...base("agr-roto", YO), servicio: "" },
    },
    services: {
      "svc-3": registro("svc-3", YO, "agr-nuevo", "2026-09-23"),
      "svc-1b": registro("svc-1b", YO, "agr-nuevo", "2026-09-21", T0 + 5),
      "svc-1a": registro("svc-1a", YO, "agr-nuevo", "2026-09-21", T0),
      "svc-2": registro("svc-2", YO, "agr-nuevo", "2026-09-22"),
      "svc-otro-acuerdo": registro("svc-otro-acuerdo", YO, "agr-viejo", "2026-09-20"),
      "svc-ajeno": registro("svc-ajeno", OTRA, "agr-nuevo", "2026-09-21"),
      "svc-roto": { ...base("svc-roto", YO), agreementId: "agr-nuevo", fecha: "21-09-2026", cantidad: 1, estado: "registrado" },
    },
    counterparties: {
      "cp-austral": contraparte("cp-austral", YO, "Austral SpA", "pyme", {
        rutSealed: SELLADO,
        rutIndex: "a".repeat(64),
        contactoSealed: SELLADO,
        uidVinculado: "u-rodrigo",
      }),
      "cp-ana": contraparte("cp-ana", YO, "Ána Pérez", "persona"),
      "cp-bodega": contraparte("cp-bodega", YO, "Bodega Norte", "pyme"),
      "cp-prov": contraparte("cp-prov", YO, "Proveedor X", "proveedor"),
      "cp-free": contraparte("cp-free", YO, "Otro freelancer", "freelancer"),
      "cp-ajena": contraparte("cp-ajena", OTRA, "Ajena SpA", "pyme"),
      "cp-rota": { ...base("cp-rota", YO), nombre: "Sin tipo" },
    },
  });
});

describe("sesión del dueño", () => {
  const consultas = [
    ["listarAcuerdos", () => listarAcuerdos(YO)],
    ["obtenerAcuerdo", () => obtenerAcuerdo(YO, "agr-nuevo")],
    ["listarRegistros", () => listarRegistros(YO, "agr-nuevo")],
    ["listarRegistrosDelUsuario", () => listarRegistrosDelUsuario(YO)],
    ["listarContrapartes", () => listarContrapartes(YO)],
  ] as const;

  it.each(consultas)("%s sin sesión redirige al login", async (_n, fn) => {
    h.sesion = null;
    await expect(fn()).rejects.toThrow("NEXT_REDIRECT");
  });

  it.each(consultas)("%s rechaza si el uid pedido no es el de la sesión", async (_n, fn) => {
    h.sesion = { uid: OTRA, roles: ["freelancer"] };
    await expect(fn()).rejects.toThrow("Acceso denegado");
  });

  it("ninguna consulta escribe", async () => {
    for (const [, fn] of consultas) await fn();
    expect(h.fs.commits).toHaveLength(0);
  });
});

describe("listarAcuerdos", () => {
  it("solo los del dueño, válidos, del más reciente al más antiguo", async () => {
    const lista = await listarAcuerdos(YO);
    expect(lista.map((a) => a.id)).toEqual(["agr-nuevo", "agr-viejo"]);
    expect(lista.every((a) => a.ownerUid === YO)).toBe(true);
  });

  it("la otra persona ve solo lo suyo", async () => {
    h.sesion = { uid: OTRA, roles: [] };
    expect((await listarAcuerdos(OTRA)).map((a) => a.id)).toEqual(["agr-ajeno"]);
  });
});

describe("obtenerAcuerdo", () => {
  it("devuelve el acuerdo propio", async () => {
    await expect(obtenerAcuerdo(YO, "agr-nuevo")).resolves.toMatchObject({ id: "agr-nuevo", ownerUid: YO });
  });

  it("null si es ajeno y null si no existe (misma respuesta)", async () => {
    await expect(obtenerAcuerdo(YO, "agr-ajeno")).resolves.toBeNull();
    await expect(obtenerAcuerdo(YO, "agr-no-existe")).resolves.toBeNull();
  });

  it("null si el documento es inválido", async () => {
    await expect(obtenerAcuerdo(YO, "agr-roto")).resolves.toBeNull();
  });

  it.each(["agreements/agr-nuevo", "../agr-nuevo", "a/b", "", "x".repeat(129)])("rechaza el id %j sin leer", async (id) => {
    const espia = vi.spyOn(h.fs.db, "collection");
    await expect(obtenerAcuerdo(YO, id)).resolves.toBeNull();
    expect(espia).not.toHaveBeenCalled();
    espia.mockRestore();
  });
});

describe("listarRegistros", () => {
  it("solo los del dueño y del acuerdo, ordenados por fecha y luego por creación", async () => {
    const lista = await listarRegistros(YO, "agr-nuevo");
    expect(lista.map((s) => s.id)).toEqual(["svc-1a", "svc-1b", "svc-2", "svc-3"]);
    expect(lista.every((s) => s.ownerUid === YO && s.agreementId === "agr-nuevo")).toBe(true);
  });

  it("un acuerdo ajeno no devuelve los registros de su dueño", async () => {
    await expect(listarRegistros(YO, "agr-ajeno")).resolves.toEqual([]);
  });
});

describe("listarRegistrosDelUsuario", () => {
  it("todos los registros válidos del dueño, de cualquier acuerdo", async () => {
    const ids = (await listarRegistrosDelUsuario(YO)).map((s) => s.id).sort();
    expect(ids).toEqual(["svc-1a", "svc-1b", "svc-2", "svc-3", "svc-otro-acuerdo"]);
  });
});

describe("listarContrapartes", () => {
  it("proyecta solo id, nombre, tipo y retieneHonorarios: nunca campos sellados", async () => {
    const lista = await listarContrapartes(YO);
    for (const c of lista) expect(Object.keys(c).sort()).toEqual(["id", "nombre", "retieneHonorarios", "tipo"]);
    const texto = JSON.stringify(lista);
    for (const prohibido of ["rutSealed", "rutIndex", "contactoSealed", "uidVinculado", "ownerUid", "wrappedDek", "u-rodrigo"]) {
      expect(texto).not.toContain(prohibido);
    }
    expect(lista.find((c) => c.id === "cp-austral")).toEqual({ id: "cp-austral", nombre: "Austral SpA", tipo: "pyme", retieneHonorarios: true });
  });

  it("solo pymes y personas del dueño, válidas, ordenadas por nombre en es-CL", async () => {
    const lista = await listarContrapartes(YO);
    expect(lista.map((c) => c.id)).toEqual(["cp-ana", "cp-austral", "cp-bodega"]);
  });
});
