/**
 * Tests de las Server Actions de honorarios con Firestore en memoria.
 * Se reemplazan sesión, Admin SDK, auditoría y Next (`vi.mock`); las reglas y
 * los esquemas son los reales. La transacción falsa junta las escrituras y las
 * aplica todas juntas al final (o ninguna si el callback lanza), como Firestore.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Datos = Record<string, unknown>;
type RefDoc = { tipo: "doc"; col: string; id: string };
type Consulta = { tipo: "query"; col: string; filtros: Array<[string, unknown]>; where: (campo: string, op: string, valor: unknown) => Consulta };
type Escritura = { op: "create" | "set" | "delete"; col: string; id: string; datos?: Datos };

const h = vi.hoisted(() => {
  const estado = {
    docs: new Map<string, Map<string, Datos>>(),
    commits: [] as Escritura[][],
    sesion: { uid: "u-diego", roles: ["freelancer"] as string[] },
    txDeAuditoria: [] as unknown[],
    txDeEscritura: [] as unknown[],
    rechazos: [] as Datos[],
  };
  return { estado };
});
const estado = h.estado;

function coleccion(col: string): Map<string, Datos> {
  let m = estado.docs.get(col);
  if (!m) estado.docs.set(col, (m = new Map()));
  return m;
}

function consulta(col: string, filtros: Array<[string, unknown]>): Consulta {
  return { tipo: "query", col, filtros, where: (campo, _op, valor) => consulta(col, [...filtros, [campo, valor]]) };
}

class TxFalsa {
  readonly escrituras: Escritura[] = [];
  async get(ref: RefDoc | Consulta) {
    if (this.escrituras.length > 0) throw new Error("Firestore: lecturas antes que escrituras");
    if (ref.tipo === "doc") {
      const d = coleccion(ref.col).get(ref.id);
      return { exists: d !== undefined, data: () => (d ? structuredClone(d) : undefined) };
    }
    const docs = [...coleccion(ref.col).values()].filter((d) => ref.filtros.every(([c, v]) => d[c] === v));
    return { docs: docs.map((d) => ({ data: () => structuredClone(d) })) };
  }
  create(ref: RefDoc, datos: Datos) {
    estado.txDeEscritura.push(this);
    this.escrituras.push({ op: "create", col: ref.col, id: ref.id, datos });
  }
  set(ref: RefDoc, datos: Datos) {
    this.escrituras.push({ op: "set", col: ref.col, id: ref.id, datos });
  }
  delete(ref: RefDoc) {
    estado.txDeEscritura.push(this);
    this.escrituras.push({ op: "delete", col: ref.col, id: ref.id });
  }
}

const dbFalsa = {
  collection: (col: string) => ({
    doc: (id: string): RefDoc => ({ tipo: "doc", col, id }),
    where: (campo: string, op: string, valor: unknown) => consulta(col, []).where(campo, op, valor),
  }),
  async runTransaction<T>(fn: (tx: TxFalsa) => Promise<T>): Promise<T> {
    const tx = new TxFalsa();
    const r = await fn(tx); // si lanza, no se aplica nada
    for (const w of tx.escrituras) {
      const m = coleccion(w.col);
      if (w.op === "create" && m.has(w.id)) throw new Error("ya existe");
      if (w.op === "delete") m.delete(w.id);
      else m.set(w.id, w.datos!);
    }
    estado.commits.push(tx.escrituras);
    return r;
  },
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { url });
  },
}));
vi.mock("../../auth/session", () => ({ requerirSesion: async () => h.estado.sesion }));
vi.mock("../../firebase/admin", () => ({ firestoreAdmin: () => dbFalsa }));
vi.mock("../../audit/registrar", () => ({
  leerCabeza: async () => ({ hash: "0".repeat(64), n: 0 }),
  // Simula el real: escribe el evento y la cabeza CON la misma transacción que recibe.
  registrarEnTransaccion: (tx: TxFalsa, entrada: Datos) => {
    h.estado.txDeAuditoria.push(tx);
    tx.create({ tipo: "doc", col: "audit", id: `ev-${h.estado.txDeAuditoria.length}` }, entrada);
    tx.set({ tipo: "doc", col: "auditHeads", id: String(entrada.ownerUid) }, { n: 1 });
  },
  registrarAuditoria: async (entrada: Datos) => {
    h.estado.rechazos.push(entrada);
  },
}));

const { crearAcuerdo, registrarServicio, eliminarRegistro } = await import("./acciones");
const INICIAL = { estado: "inicial" } as const;
const T0 = 1_780_000_000_000;

function base(id: string, ownerUid: string) {
  return { id, ownerUid, creadoEn: T0, actualizadoEn: T0 };
}

function sembrar() {
  estado.docs.clear();
  estado.commits.length = 0;
  estado.txDeAuditoria.length = 0;
  estado.txDeEscritura.length = 0;
  estado.rechazos.length = 0;
  estado.sesion = { uid: "u-diego", roles: ["freelancer"] };

  coleccion("users").set("u-diego", {
    uid: "u-diego",
    roles: ["freelancer"],
    nombreVisible: "Diego",
    tipoContribuyente: "persona_natural",
    llevaContabilidad: false,
    inicioActividades: true,
    creadoEn: T0,
  });
  coleccion("counterparties").set("cp-diego-austral", {
    ...base("cp-diego-austral", "u-diego"),
    nombre: "Austral SpA",
    tipo: "pyme",
    retieneHonorarios: true,
    uidVinculado: "u-rodrigo",
  });
  coleccion("counterparties").set("cp-ajena", { ...base("cp-ajena", "u-otra"), nombre: "Ajena", tipo: "pyme", retieneHonorarios: false });
  const acuerdo = (id: string, ownerUid: string, unidad: "dia" | "proyecto" = "dia") => ({
    ...base(id, ownerUid),
    freelancerUid: ownerUid,
    clienteId: "cp-diego-austral",
    servicio: "Desarrollo web",
    tarifa: { unidad, monto: 85_000 },
    periodo: { desde: "2026-09-01", hasta: "2026-12-31" },
    diasHabilesSolamente: true,
    permiteMedioDia: true,
    permiteHorasExtra: false,
    clienteRetiene: true,
    requiereBte: false,
    estado: "activo",
    origen: "manual",
  });
  coleccion("agreements").set("agr-diego", acuerdo("agr-diego", "u-diego"));
  coleccion("agreements").set("agr-proyecto", acuerdo("agr-proyecto", "u-diego", "proyecto"));
  coleccion("agreements").set("agr-ajeno", acuerdo("agr-ajeno", "u-otra"));
  const registro = (id: string, ownerUid: string, agreementId: string, fecha: string, est: string) => ({
    ...base(id, ownerUid),
    agreementId,
    fecha,
    cantidad: 1,
    estado: est,
  });
  coleccion("services").set("svc-reg", registro("svc-reg", "u-diego", "agr-diego", "2026-09-21", "registrado"));
  coleccion("services").set("svc-env", registro("svc-env", "u-diego", "agr-diego", "2026-09-22", "enviado"));
  coleccion("services").set("svc-ajeno", registro("svc-ajeno", "u-otra", "agr-ajeno", "2026-09-21", "registrado"));
}

const entradaAcuerdo = {
  clienteId: "cp-diego-austral",
  servicio: "Mantención del portal",
  unidad: "dia" as const,
  monto: 85_000,
  desde: "2026-12-01",
  hasta: "2026-12-31",
  diasHabilesSolamente: true,
  permiteMedioDia: true,
  permiteHorasExtra: true,
};

/** Escrituras de negocio (sin auditoría) aplicadas en todos los commits. */
const escriturasDeNegocio = () => estado.commits.flat().filter((w) => w.col !== "audit" && w.col !== "auditHeads");

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T15:00:00Z"));
});
afterAll(() => vi.useRealTimers());
beforeEach(sembrar);

describe("crearAcuerdo", () => {
  it("crea el acuerdo con clienteRetiene de la contraparte y la auditoría en la MISMA transacción", async () => {
    await expect(crearAcuerdo(INICIAL, entradaAcuerdo)).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(estado.commits).toHaveLength(1);
    const [commit] = estado.commits;
    const creado = commit!.find((w) => w.col === "agreements")!;
    expect(creado.datos).toMatchObject({
      ownerUid: "u-diego",
      freelancerUid: "u-diego",
      clienteUid: "u-rodrigo",
      clienteRetiene: true,
      requiereBte: false,
      permiteHorasExtra: false, // unidad "dia": se anula
      estado: "activo",
      origen: "manual",
    });
    expect(commit!.some((w) => w.col === "audit" && w.datos?.accion === "acuerdo.crear")).toBe(true);
    expect(commit!.some((w) => w.col === "auditHeads")).toBe(true);
    expect(estado.txDeAuditoria[0]).toBe(estado.txDeEscritura[0]);
  });

  it("rechaza clienteRetiene (u otra clave extra) en la entrada por strict", async () => {
    const r = await crearAcuerdo(INICIAL, { ...entradaAcuerdo, clienteRetiene: false } as never);
    expect(r.estado).toBe("error");
    expect(estado.commits).toHaveLength(0);
  });

  it("rechaza una contraparte ajena, no escribe nada y audita el rechazo sin PII", async () => {
    const r = await crearAcuerdo(INICIAL, { ...entradaAcuerdo, clienteId: "cp-ajena" });
    expect(r).toMatchObject({ estado: "error", errores: ["No encontramos ese cliente entre tus contrapartes."] });
    expect(escriturasDeNegocio()).toHaveLength(0);
    expect(estado.rechazos).toEqual([
      expect.objectContaining({ ownerUid: "u-diego", resultado: "rechazado", motivo: "codigo=contraparte_no_encontrada", accion: "acuerdo.crear" }),
    ]);
  });

  it("rechaza un rol distinto de freelancer sin tocar Firestore", async () => {
    estado.sesion = { uid: "u-diego", roles: ["pyme"] };
    const r = await crearAcuerdo(INICIAL, entradaAcuerdo);
    expect(r.estado).toBe("error");
    expect(estado.commits).toHaveLength(0);
    expect(estado.rechazos[0]).toMatchObject({ resultado: "rechazado", motivo: "codigo=rol_no_freelancer" });
  });

  it("falla cerrado si no hay perfil (no supone requiereBte)", async () => {
    coleccion("users").clear();
    const r = await crearAcuerdo(INICIAL, entradaAcuerdo);
    expect(r).toMatchObject({ estado: "error", errores: ["Completa tu perfil antes de crear acuerdos."] });
    expect(estado.commits).toHaveLength(0);
  });

  it("sin inicio de actividades marca requiereBte", async () => {
    coleccion("users").get("u-diego")!.inicioActividades = false;
    await expect(crearAcuerdo(INICIAL, entradaAcuerdo)).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(estado.commits[0]!.find((w) => w.col === "agreements")!.datos).toMatchObject({ requiereBte: true });
  });

  it("rechaza ids con '/' y texto con caracteres de control o bidi", async () => {
    expect((await crearAcuerdo(INICIAL, { ...entradaAcuerdo, clienteId: "../cp-ajena" })).estado).toBe("error");
    expect((await crearAcuerdo(INICIAL, { ...entradaAcuerdo, servicio: "Portal ‮web" })).estado).toBe("error");
    expect((await crearAcuerdo(INICIAL, { ...entradaAcuerdo, servicio: "Portal\nweb" })).estado).toBe("error");
    expect(estado.commits).toHaveLength(0);
  });
});

describe("registrarServicio", () => {
  it("registra con la auditoría en la misma transacción y descarta el hito si no es proyecto", async () => {
    const r = await registrarServicio(INICIAL, { agreementId: "agr-diego", fecha: "2026-09-23", cantidad: 1, hito: "no aplica", nota: "Línea 1\nLínea 2" });
    expect(r.estado).toBe("ok");
    expect(estado.commits).toHaveLength(1);
    const commit = estado.commits[0]!;
    const creado = commit.find((w) => w.col === "services")!;
    expect(creado.datos).toMatchObject({ agreementId: "agr-diego", estado: "registrado", nota: "Línea 1\nLínea 2" });
    expect(creado.datos).not.toHaveProperty("hito");
    expect(commit.some((w) => w.col === "audit" && w.datos?.accion === "servicio.registrar")).toBe(true);
    expect(estado.txDeAuditoria[0]).toBe(estado.txDeEscritura[0]);
  });

  it("guarda el hito en un acuerdo por proyecto", async () => {
    const r = await registrarServicio(INICIAL, { agreementId: "agr-proyecto", fecha: "2026-09-23", cantidad: 1, hito: "Maqueta" });
    expect(r.estado).toBe("ok");
    expect(estado.commits[0]!.find((w) => w.col === "services")!.datos).toMatchObject({ hito: "Maqueta" });
  });

  it("aplica las reglas dentro de la transacción: duplicado y fecha futura no escriben", async () => {
    const dup = await registrarServicio(INICIAL, { agreementId: "agr-diego", fecha: "2026-09-21", cantidad: 1 });
    expect(dup.estado).toBe("error");
    const futuro = await registrarServicio(INICIAL, { agreementId: "agr-diego", fecha: "2026-12-07", cantidad: 1 });
    expect(futuro).toMatchObject({ estado: "error" });
    expect(escriturasDeNegocio()).toHaveLength(0);
    expect(estado.rechazos).toHaveLength(0); // reglas de negocio: no son intentos denegados
  });

  it("rechaza un acuerdo ajeno y audita el rechazo", async () => {
    const r = await registrarServicio(INICIAL, { agreementId: "agr-ajeno", fecha: "2026-09-23", cantidad: 1 });
    expect(r).toMatchObject({ estado: "error", errores: ["No encontramos ese acuerdo."] });
    expect(escriturasDeNegocio()).toHaveLength(0);
    expect(estado.rechazos[0]).toMatchObject({ motivo: "codigo=acuerdo_no_encontrado", recurso: { coleccion: "agreements", id: "agr-ajeno" } });
  });

  it("rechaza un rol distinto de freelancer", async () => {
    estado.sesion = { uid: "u-diego", roles: ["pyme", "contador"] };
    expect((await registrarServicio(INICIAL, { agreementId: "agr-diego", fecha: "2026-09-23", cantidad: 1 })).estado).toBe("error");
    expect(estado.commits).toHaveLength(0);
  });

  it("rechaza claves extra (estado), ids con '/' y nota con caracteres de control", async () => {
    const extra = await registrarServicio(INICIAL, { agreementId: "agr-diego", fecha: "2026-09-23", cantidad: 1, estado: "confirmado" } as never);
    expect(extra.estado).toBe("error");
    expect((await registrarServicio(INICIAL, { agreementId: "agr/diego", fecha: "2026-09-23", cantidad: 1 })).estado).toBe("error");
    expect((await registrarServicio(INICIAL, { agreementId: "agr-diego", fecha: "2026-09-23", cantidad: 1, nota: "hola\u0007" })).estado).toBe("error");
    expect((await registrarServicio(INICIAL, { agreementId: "agr-proyecto", fecha: "2026-09-23", cantidad: 1, hito: "Hito⁦x" })).estado).toBe("error");
    expect(estado.commits).toHaveLength(0);
  });
});

describe("eliminarRegistro", () => {
  it("elimina un registro propio en estado registrado, con auditoría en la misma transacción", async () => {
    const r = await eliminarRegistro(INICIAL, { agreementId: "agr-diego", entryId: "svc-reg" });
    expect(r.estado).toBe("ok");
    const commit = estado.commits[0]!;
    expect(commit).toEqual(expect.arrayContaining([expect.objectContaining({ op: "delete", col: "services", id: "svc-reg" })]));
    expect(commit.some((w) => w.col === "audit" && w.datos?.accion === "servicio.eliminar")).toBe(true);
    expect(estado.txDeAuditoria[0]).toBe(estado.txDeEscritura[0]);
    expect(coleccion("services").has("svc-reg")).toBe(false);
  });

  it("no elimina un registro ya enviado", async () => {
    const r = await eliminarRegistro(INICIAL, { agreementId: "agr-diego", entryId: "svc-env" });
    expect(r.estado).toBe("error");
    expect(coleccion("services").has("svc-env")).toBe(true);
  });

  it("rechaza un registro ajeno (o de otro acuerdo) y audita el rechazo", async () => {
    expect((await eliminarRegistro(INICIAL, { agreementId: "agr-ajeno", entryId: "svc-ajeno" })).estado).toBe("error");
    expect((await eliminarRegistro(INICIAL, { agreementId: "agr-proyecto", entryId: "svc-reg" })).estado).toBe("error");
    expect(coleccion("services").has("svc-ajeno")).toBe(true);
    expect(coleccion("services").has("svc-reg")).toBe(true);
    expect(estado.rechazos.map((x) => x.motivo)).toEqual(["codigo=registro_no_encontrado", "codigo=registro_no_encontrado"]);
  });

  it("rechaza un rol distinto de freelancer", async () => {
    estado.sesion = { uid: "u-diego", roles: ["pyme"] };
    expect((await eliminarRegistro(INICIAL, { agreementId: "agr-diego", entryId: "svc-reg" })).estado).toBe("error");
    expect(coleccion("services").has("svc-reg")).toBe(true);
  });
});
