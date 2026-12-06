/**
 * Confirmación del cliente (T-18) de punta a punta con Firestore en memoria,
 * auditoría REAL (hash encadenado) y pepper de tokens REAL en modo emulador.
 * Se reemplazan solo la sesión, el Admin SDK, `next/headers` y `next/cache`.
 *
 * Concurrencia: las transacciones del Admin SDK (servidor) son pesimistas:
 * bloquean los documentos que leen hasta confirmar, así que dos transacciones
 * sobre la misma confirmación se serializan. El doble en memoria no bloquea, por
 * eso aquí se envuelve `runTransaction` con un candado que modela esa garantía.
 * Datos 100 % sintéticos.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import type { AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  db: null as unknown,
  sesion: { uid: "u-diego", roles: ["freelancer"] as string[] },
  xff: "198.51.100.20, 35.191.0.1",
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({ requerirSesion: async () => h.sesion }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": h.xff }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), io: vi.fn(async () => undefined) }));

const { enviarAlCliente } = await import("./acciones");
const { decidirConfirmacion } = await import("./publico");
const { obtenerConfirmacionPublica, listarConfirmaciones } = await import("./consultas");
const { hashToken } = await import("./token");
const { pepperTokens } = await import("@/lib/crypto/sealer");
const { LIMITE_DECIDIR_IP, LIMITE_ENVIAR } = await import("./limite");

const T0 = Date.parse("2026-12-05T15:00:00Z");
const DIA = 24 * 60 * 60 * 1000;
const INICIAL = { estado: "inicial" } as const;

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
}

/** Serializa transacciones como las bloquea el Admin SDK. */
function conCandado(fs: FirestoreMemoria) {
  let cola: Promise<unknown> = Promise.resolve();
  return {
    ...fs.db,
    runTransaction<T>(fn: Parameters<FirestoreMemoria["db"]["runTransaction"]>[0]): Promise<T> {
      const r = cola.then(() => fs.db.runTransaction(fn)) as Promise<T>;
      cola = r.catch(() => undefined);
      return r;
    },
  };
}

const base = (id: string, ownerUid = "u-diego"): Datos => ({ id, ownerUid, creadoEn: T0 - 10 * DIA, actualizadoEn: T0 - 10 * DIA });
const registro = (id: string, fecha: string, extra: Datos = {}): Datos => ({ ...base(id), agreementId: "agr-1", fecha, cantidad: 1, estado: "registrado", ...extra });

function sembrar() {
  h.fs = crearFirestoreMemoria({
    users: {
      "u-diego": { uid: "u-diego", roles: ["freelancer"], nombreVisible: "Diego Fuentes", tipoContribuyente: "persona_natural", llevaContabilidad: false, inicioActividades: true, creadoEn: T0 - 99 * DIA },
    },
    agreements: {
      "agr-1": {
        ...base("agr-1"),
        freelancerUid: "u-diego",
        clienteId: "cp-austral",
        servicio: "Mantención del portal de clientes",
        tarifa: { unidad: "dia", monto: 85_000 },
        periodo: { desde: "2026-11-02", hasta: "2026-12-31" },
        diasHabilesSolamente: true,
        permiteMedioDia: true,
        permiteHorasExtra: false,
        clienteRetiene: true,
        requiereBte: false,
        estado: "activo",
        origen: "manual",
      },
      "agr-otro": { ...base("agr-otro", "u-otra"), freelancerUid: "u-otra", clienteId: "cp-x", servicio: "Otro", tarifa: { unidad: "dia", monto: 1 }, periodo: { desde: "2026-11-02", hasta: "2026-12-31" }, clienteRetiene: true, estado: "activo", origen: "manual" },
    },
    services: {
      s1: registro("s1", "2026-11-02"),
      s2: registro("s2", "2026-11-03"),
      s3: registro("s3", "2026-11-04", { cantidad: 0.5, nota: "Reunión de avance" }),
      s4: registro("s4", "2026-11-05"),
      s5: registro("s5", "2026-11-06", { estado: "confirmado", confirmationId: "conf-vieja" }),
    },
  });
  h.db = conCandado(h.fs);
}

function eventos(uid = "u-diego"): AuditEvent[] {
  return (Object.values(h.fs.docs("audit")) as AuditEvent[]).filter((e) => e.ownerUid === uid).sort((a, b) => a.id.localeCompare(b.id));
}

function cadenaOk(uid = "u-diego") {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string };
  return verificarCadena(eventos(uid), { cabezaEsperada: cabeza.hash }).ok;
}

async function enviar(entryIds: string[] = ["s1", "s2", "s3", "s4"]): Promise<string> {
  const r = await enviarAlCliente(INICIAL, { agreementId: "agr-1", entryIds });
  if (r.estado !== "ok") throw new Error(`envío falló: ${JSON.stringify(r)}`);
  return r.enlace.replace("/confirmar/", "");
}

const decidir = (token: string, decision: Parameters<typeof decidirConfirmacion>[1]["decision"]) => decidirConfirmacion(INICIAL, { token, decision });

let errores: ReturnType<typeof vi.spyOn>;
beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
beforeEach(() => {
  vi.setSystemTime(T0);
  entornoEmulador();
  h.sesion = { uid: "u-diego", roles: ["freelancer"] };
  h.xff = "198.51.100.20, 35.191.0.1";
  sembrar();
  errores = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => vi.useRealTimers());

describe("enviarAlCliente", () => {
  it("genera un link de un uso, guarda solo el HMAC y pasa los días a enviado en una transacción", async () => {
    const r = await enviarAlCliente(INICIAL, { agreementId: "agr-1", entryIds: ["s1", "s2"] });
    expect(r).toMatchObject({ estado: "ok", venceEn: T0 + 7 * DIA, enviados: 2 });
    if (r.estado !== "ok") return;
    expect(r.enlace).toMatch(/^\/confirmar\/[A-Za-z0-9_-]{43}$/);
    const token = r.enlace.slice("/confirmar/".length);

    const confs = Object.values(h.fs.docs("confirmations"));
    expect(confs).toHaveLength(1);
    expect(confs[0]).toMatchObject({
      ownerUid: "u-diego",
      agreementId: "agr-1",
      entryIds: ["s1", "s2"],
      tokenHash: hashToken(token, pepperTokens()),
      expiraEn: T0 + 7 * DIA,
      decision: "pendiente",
      entryIdsConfirmados: [],
    });
    const id = (confs[0] as { id: string }).id;
    expect(h.fs.leer("services", "s1")).toMatchObject({ estado: "enviado", confirmationId: id });
    expect(h.fs.leer("services", "s3")).toMatchObject({ estado: "registrado" });

    // El token no queda en ninguna colección ni en los logs.
    for (const col of ["confirmations", "services", "audit", "rateLimits", "auditHeads"]) expect(JSON.stringify(h.fs.docs(col))).not.toContain(token);
    expect(JSON.stringify(errores.mock.calls)).not.toContain(token);

    // Confirmación, registros y auditoría en el MISMO lote.
    const lote = h.fs.commits.find((l) => l.some((w) => w.col === "confirmations"))!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["confirmations", "services", "audit", "auditHeads"]));
    expect(eventos()[0]).toMatchObject({ accion: "confirmacion.enviar", resultado: "ok", actor: { tipo: "usuario", id: "u-diego" }, motivo: "agreementId=agr-1;registros=2;linksPrevios=0" });
    expect(h.fs.leer("rateLimits", "u-diego")).toMatchObject({ enviarConfirmacion: { n: 1 } });
    expect(cadenaOk()).toBe(true);
  });

  it("no envía días ya confirmados, ajenos ni de otro acuerdo", async () => {
    expect(await enviarAlCliente(INICIAL, { agreementId: "agr-1", entryIds: ["s5"] })).toMatchObject({ estado: "error" });
    h.fs.sembrar("services", "s-otra", { ...registro("s-otra", "2026-11-02"), ownerUid: "u-otra", agreementId: "agr-otro" });
    expect(await enviarAlCliente(INICIAL, { agreementId: "agr-1", entryIds: ["s1", "s-otra"] })).toMatchObject({ estado: "error" });
    expect(await enviarAlCliente(INICIAL, { agreementId: "agr-otro", entryIds: ["s1"] })).toMatchObject({ estado: "error", errores: ["No encontramos ese acuerdo."] });
    expect(h.fs.docs("confirmations")).toEqual({});
    expect(h.fs.leer("services", "s1")).toMatchObject({ estado: "registrado" });
    expect(eventos().map((e) => e.motivo)).toEqual(["codigo=registro_no_encontrado", "codigo=acuerdo_no_encontrado"]);
  });

  it("exige rol freelancer", async () => {
    h.sesion = { uid: "u-diego", roles: ["pyme"] };
    expect(await enviarAlCliente(INICIAL, { agreementId: "agr-1", entryIds: ["s1"] })).toMatchObject({ estado: "error" });
    expect(eventos()[0]).toMatchObject({ resultado: "rechazado", motivo: "codigo=rol_no_freelancer" });
  });

  it("reenviar anula el link anterior y el nuevo sigue funcionando", async () => {
    const viejo = await enviar(["s1", "s2"]);
    vi.setSystemTime(T0 + 1000);
    const nuevo = await enviar(["s1", "s2"]);
    expect(await decidir(viejo, { tipo: "confirmar", entryIds: ["s1", "s2"] })).toMatchObject({ estado: "error", errores: [expect.stringMatching(/venció/)] });
    expect(await decidir(nuevo, { tipo: "confirmar", entryIds: ["s1", "s2"] })).toMatchObject({ estado: "ok", confirmados: 2 });
    expect(eventos().find((e) => e.accion === "confirmacion.enviar" && e.motivo?.endsWith("linksPrevios=1"))).toBeDefined();
  });

  it(`límite de ${LIMITE_ENVIAR.max} links por hora en rateLimits/{uid} con merge`, async () => {
    h.fs.sembrar("rateLimits", "u-diego", { siiSync: { ventanaInicio: T0, n: 1 } });
    for (let i = 0; i < LIMITE_ENVIAR.max; i++) await enviar(["s1"]);
    const r = await enviarAlCliente(INICIAL, { agreementId: "agr-1", entryIds: ["s1"] });
    expect(r).toMatchObject({ estado: "error", errores: [expect.stringMatching(/^Espera un momento/)] });
    expect(h.fs.leer("rateLimits", "u-diego")).toMatchObject({ siiSync: { n: 1 }, enviarConfirmacion: { n: LIMITE_ENVIAR.max } });
  });
});

describe("obtenerConfirmacionPublica", () => {
  it("muestra servicio, nombre visible y días con monto, sin ids de usuario ni datos sellados", async () => {
    const token = await enviar();
    const v = await obtenerConfirmacionPublica(token, "198.51.100.20");
    expect(v).toMatchObject({
      estado: "vigente",
      servicio: "Mantención del portal de clientes",
      prestador: "Diego Fuentes",
      unidad: "dia",
      total: 297_500,
      clienteRetiene: true,
      // 5 de diciembre: faltan menos de 45 días para fin de año → también la tasa de 2027.
      tasas: [
        { anio: 2026, tasaBp: 1525 },
        { anio: 2027, tasaBp: 1600 },
      ],
      venceEn: T0 + 7 * DIA,
    });
    if (v.estado !== "vigente") return;
    expect(v.dias.map((d) => [d.fecha, d.monto])).toEqual([
      ["2026-11-02", 85_000],
      ["2026-11-03", 85_000],
      ["2026-11-04", 42_500],
      ["2026-11-05", 85_000],
    ]);
    expect(JSON.stringify(v)).not.toContain("u-diego");
    expect(JSON.stringify(v)).not.toContain("tokenHash");
    // Contador por IP con HMAC: la IP no aparece en claro.
    expect(JSON.stringify(h.fs.docs("rateLimits"))).not.toContain("198.51.100.20");
  });

  it("inválido, alterado, usado y expirado", async () => {
    const token = await enviar();
    expect(await obtenerConfirmacionPublica("no-es-un-token", "ip")).toMatchObject({ estado: "invalido" });
    const alterado = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    expect(await obtenerConfirmacionPublica(alterado, "ip")).toMatchObject({ estado: "invalido" });
    vi.setSystemTime(T0 + 7 * DIA);
    expect(await obtenerConfirmacionPublica(token, "ip")).toMatchObject({ estado: "expirado" });
    vi.setSystemTime(T0 + 1);
    await decidir(token, { tipo: "objetar", comentario: "No reconozco estos días." });
    expect(await obtenerConfirmacionPublica(token, "ip")).toMatchObject({ estado: "usado" });
  });
});

describe("decidirConfirmacion", () => {
  it("confirmación parcial: lo marcado queda confirmado y el resto objetado, con auditoría sin PII", async () => {
    const token = await enviar();
    const comentario = "El jueves 5 no se trabajó; el resto, ok.";
    const r = await decidir(token, { tipo: "confirmar", entryIds: ["s1", "s2", "s3"], comentario });
    expect(r).toMatchObject({ estado: "ok", confirmados: 3, objetados: 1 });

    const conf = Object.values(h.fs.docs("confirmations"))[0] as Datos;
    expect(conf).toMatchObject({ usadoEn: T0, decision: "confirmado", entryIdsConfirmados: ["s1", "s2", "s3"], comentario });
    for (const id of ["s1", "s2", "s3"]) expect(h.fs.leer("services", id)).toMatchObject({ estado: "confirmado", confirmationId: conf.id });
    expect(h.fs.leer("services", "s4")).toMatchObject({ estado: "objetado", confirmationId: conf.id });

    const ev = eventos().at(-1)!;
    expect(ev).toMatchObject({
      accion: "confirmacion.decidir",
      resultado: "ok",
      actor: { tipo: "sistema", id: "link-confirmacion" },
      recurso: { coleccion: "confirmations", id: conf.id },
      motivo: "decision=confirmado;confirmados=3;objetados=1;comentario=si",
    });
    expect(JSON.stringify(eventos())).not.toContain("jueves");
    expect(cadenaOk()).toBe(true);

    // El freelancer ve la respuesta y el comentario (sin el hash).
    const lista = await listarConfirmaciones("u-diego", "agr-1");
    expect(lista[0]).toMatchObject({ estadoLink: "usado", decision: "confirmado", comentario });
    expect(JSON.stringify(lista)).not.toContain("tokenHash");
  });

  it("objetar todo exige comentario", async () => {
    const token = await enviar();
    expect(await decidir(token, { tipo: "objetar", comentario: "" })).toMatchObject({ estado: "error" });
    expect(await decidir(token, { tipo: "objetar", comentario: "Ojo‮texto" })).toMatchObject({ estado: "error", errores: ["Quita los caracteres especiales o invisibles del texto."] });
    expect(Object.values(h.fs.docs("confirmations"))[0]).not.toHaveProperty("usadoEn");
    const r = await decidir(token, { tipo: "objetar", comentario: "Esos días estuve de vacaciones." });
    expect(r).toMatchObject({ estado: "ok", confirmados: 0, objetados: 4 });
    expect(Object.values(h.fs.docs("confirmations"))[0]).toMatchObject({ decision: "objetado", entryIdsConfirmados: [] });
  });

  it("un solo uso: el segundo intento se rechaza y se audita", async () => {
    const token = await enviar();
    expect(await decidir(token, { tipo: "confirmar", entryIds: ["s1"] })).toMatchObject({ estado: "ok" });
    const r = await decidir(token, { tipo: "confirmar", entryIds: ["s1", "s2", "s3", "s4"] });
    expect(r).toMatchObject({ estado: "error", errores: [expect.stringMatching(/ya se usó/)] });
    expect(h.fs.leer("services", "s2")).toMatchObject({ estado: "objetado" });
    expect(eventos().at(-1)).toMatchObject({ accion: "confirmacion.decidir", resultado: "rechazado", motivo: "codigo=ya_usado" });
    expect(cadenaOk()).toBe(true);
  });

  it("expirado: no cambia nada", async () => {
    const token = await enviar();
    vi.setSystemTime(T0 + 7 * DIA + 1);
    expect(await decidir(token, { tipo: "confirmar", entryIds: ["s1"] })).toMatchObject({ estado: "error", errores: [expect.stringMatching(/venció/)] });
    expect(h.fs.leer("services", "s1")).toMatchObject({ estado: "enviado" });
    expect(eventos().at(-1)).toMatchObject({ resultado: "rechazado", motivo: "codigo=expirado" });
  });

  it("token alterado o mal formado: inválido, sin tocar nada ni auditar en la cadena de nadie", async () => {
    const token = await enviar();
    const n = eventos().length;
    const alterado = `${token.slice(0, 10)}${token[10] === "x" ? "y" : "x"}${token.slice(11)}`;
    expect(await decidir(alterado, { tipo: "confirmar", entryIds: ["s1"] })).toMatchObject({ estado: "error", errores: [expect.stringMatching(/no es válido/)] });
    expect(await decidir("corto", { tipo: "confirmar", entryIds: ["s1"] })).toMatchObject({ estado: "error", errores: [expect.stringMatching(/no es válido/)] });
    expect(h.fs.leer("services", "s1")).toMatchObject({ estado: "enviado" });
    expect(eventos()).toHaveLength(n);
  });

  it("no confirma días que no están en el link", async () => {
    const token = await enviar(["s1", "s2"]);
    expect(await decidir(token, { tipo: "confirmar", entryIds: ["s1", "s3"] })).toMatchObject({ estado: "error" });
    expect(h.fs.leer("services", "s3")).toMatchObject({ estado: "registrado" });
    expect(Object.values(h.fs.docs("confirmations"))[0]).not.toHaveProperty("usadoEn");
  });

  it("concurrencia: dos decisiones a la vez con el mismo link, solo una gana", async () => {
    const token = await enviar();
    h.xff = "198.51.100.21, 35.191.0.1";
    const [a, b] = await Promise.all([
      decidir(token, { tipo: "confirmar", entryIds: ["s1", "s2", "s3", "s4"] }),
      decidir(token, { tipo: "objetar", comentario: "No reconozco nada." }),
    ]);
    const estados = [a.estado, b.estado].sort();
    expect(estados).toEqual(["error", "ok"]);
    const conf = Object.values(h.fs.docs("confirmations"))[0] as Datos;
    // Los registros quedan coherentes con la decisión que ganó.
    const esperado = conf.decision === "confirmado" ? "confirmado" : "objetado";
    for (const id of ["s1", "s2", "s3", "s4"]) expect(h.fs.leer("services", id)).toMatchObject({ estado: esperado });
    expect(eventos().filter((e) => e.accion === "confirmacion.decidir" && e.resultado === "ok")).toHaveLength(1);
    expect(cadenaOk()).toBe(true);
  });

  it("límite por token: 5 intentos por hora aunque cambie la IP", async () => {
    const token = await enviar();
    for (let i = 0; i < 5; i++) {
      h.xff = `203.0.113.${i}, 35.191.0.1`;
      await decidir(token, { tipo: "confirmar", entryIds: ["s9"] }); // falla por día ajeno, pero cuenta
    }
    h.xff = "203.0.113.99, 35.191.0.1";
    expect(await decidir(token, { tipo: "confirmar", entryIds: ["s1"] })).toMatchObject({ estado: "error", errores: [expect.stringMatching(/^Espera un momento/)] });
    expect(Object.values(h.fs.docs("confirmations"))[0]).not.toHaveProperty("usadoEn");
  });

  it(`límite por IP: ${LIMITE_DECIDIR_IP.max} decisiones cada 10 minutos, con caducaEn para TTL`, async () => {
    for (let i = 0; i < LIMITE_DECIDIR_IP.max; i++) await decidir(`${"A".repeat(40)}${String(i).padStart(3, "0")}`, { tipo: "confirmar", entryIds: ["s1"] });
    const r = await decidir(`${"B".repeat(43)}`, { tipo: "confirmar", entryIds: ["s1"] });
    expect(r).toMatchObject({ estado: "error", errores: [expect.stringMatching(/^Espera un momento/)] });
    const docs = h.fs.docs("rateLimits");
    const ip = Object.entries(docs).find(([id]) => id.startsWith("pub-ip-"))!;
    expect(ip[1]).toMatchObject({ decidirConfirmacion: { n: LIMITE_DECIDIR_IP.max } });
    // Date real en producción (TTL); con el reloj falso de Vitest el doble lo clona como objeto.
    expect(ip[1]).toHaveProperty("caducaEn");
  });
});
