/**
 * Consentimiento SII: reglas puras, registro de la decisión y revocación con
 * borrado de lo importado (Firestore en memoria y auditoría REAL).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import type { AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";
import {
  DecisionConsentimientoSchema,
  elegirVigente,
  enLotes,
  esConsentimientoVigente,
  INSTITUCION_SII,
  vigenteHastaDesde,
} from "./consentimiento";
import { consentimientoSiiPrueba, sembrarConsentimiento } from "./consentimiento-prueba";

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

const { decidirConsentimientoSii, revocarConsentimientoSii } = await import("./acciones");

const UID = "u-camila";
const OTRO = "u-rodrigo";
const T0 = Date.UTC(2026, 10, 15, 15, 0, 0); // 2026-11-15 en Santiago

const auditoria = (uid = UID) =>
  (Object.values(h.fs.docs("audit")) as unknown as AuditEvent[]).filter((e) => e.ownerUid === uid).sort((a, b) => a.id.localeCompare(b.id));
const consentimientosDe = (uid = UID) => Object.values(h.fs.docs("consents")).filter((c) => c.ownerUid === uid);

function cadenaValida(uid = UID): boolean {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string } | undefined;
  return verificarCadena(auditoria(uid), cabeza ? { cabezaEsperada: cabeza.hash } : {}).ok;
}

function fd(campos: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
}

function documento(id: string, ownerUid: string, origen: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid,
    creadoEn: 1,
    actualizadoEn: 1,
    tipo: { clase: "dte", codigo: 33 },
    direccion: "emitido",
    folio: id,
    fechaEmision: "2026-10-10",
    contraparteNombre: "Comercial Los Boldos Ltda.",
    neto: 100,
    iva: 19,
    exento: 0,
    total: 119,
    moneda: "CLP",
    estadoPago: "pendiente",
    origen,
    ...extra,
  };
}

const obligacion = (id: string, ownerUid: string): Datos => ({
  id,
  ownerUid,
  creadoEn: 1,
  actualizadoEn: 1,
  tipo: "F29",
  descripcion: "IVA",
  periodo: "2026-10",
  vencimiento: "2026-11-20",
  monto: 1,
  estado: "pendiente",
  fuente: "demo",
});

beforeEach(() => {
  h.fs = crearFirestoreMemoria();
  h.sesion = { uid: UID, roles: ["pyme"] };
  h.refresh.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});

describe("reglas puras", () => {
  it("vigenteHastaDesde suma meses, ajusta fin de mes y respeta el máximo de 36", () => {
    expect(vigenteHastaDesde("2026-11-15", 12)).toBe("2027-11-15");
    expect(vigenteHastaDesde("2026-01-31", 1)).toBe("2026-02-28");
    expect(vigenteHastaDesde("2026-11-30", 36)).toBe("2029-11-30");
    expect(() => vigenteHastaDesde("2026-11-15", 37)).toThrow(RangeError);
    expect(() => vigenteHastaDesde("2026-11-15", 0)).toThrow(RangeError);
  });

  it("vigente = autorizado, mismo tipo e institución, y hasta hoy incluido", () => {
    const c = consentimientoSiiPrueba(UID, "mock", { vigenteHasta: "2026-11-15" }) as never;
    expect(esConsentimientoVigente(c, "mock", "2026-11-15")).toBe(true);
    expect(esConsentimientoVigente(c, "mock", "2026-11-16")).toBe(false);
    expect(esConsentimientoVigente(c, "rcv_archivo", "2026-11-15")).toBe(false);
    for (const estado of ["revocado", "rechazado", "pendiente", "expirado"]) {
      expect(esConsentimientoVigente({ ...(c as object), estado } as never, "mock", "2026-11-01")).toBe(false);
    }
    const viejo = consentimientoSiiPrueba(UID, "mock", { creadoEn: 1, vigenteHasta: "2027-01-01" }) as never;
    const nuevo = consentimientoSiiPrueba(UID, "mock", { creadoEn: 2, vigenteHasta: "2028-01-01" }) as never;
    expect(elegirVigente([viejo, nuevo], "mock", "2026-11-15")).toBe(nuevo);
  });

  it("aceptar exige plazo entre 1 y 36; rechazar no; nada viene por defecto", () => {
    expect(DecisionConsentimientoSchema.safeParse({ decision: "aceptar", origen: "mock" }).success).toBe(false);
    expect(DecisionConsentimientoSchema.safeParse({ decision: "aceptar", origen: "mock", meses: "37" }).success).toBe(false);
    expect(DecisionConsentimientoSchema.safeParse({ decision: "aceptar", origen: "mock", meses: "12" }).success).toBe(true);
    expect(DecisionConsentimientoSchema.safeParse({ decision: "rechazar", origen: "rcv_archivo" }).success).toBe(true);
    expect(DecisionConsentimientoSchema.safeParse({ origen: "mock", meses: "12" }).success).toBe(false);
  });

  it("enLotes corta en bloques de 400", () => {
    expect(enLotes(Array.from({ length: 801 }, (_, i) => i)).map((l) => l.length)).toEqual([400, 400, 1]);
  });
});

describe("decidirConsentimientoSii", () => {
  it("sin sesión rechaza y no escribe", async () => {
    h.sesion = null;
    await expect(decidirConsentimientoSii(null, fd({ decision: "aceptar", origen: "mock", meses: "12" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });

  it("aceptar registra el consentimiento y su auditoría en la misma transacción", async () => {
    const r = await decidirConsentimientoSii(null, fd({ decision: "aceptar", origen: "rcv_archivo", meses: "12" }));
    expect(r).toEqual({ ok: true, mensaje: "Gracias. Autorizaste el acceso hasta el 15-11-2027. Puedes revocarlo cuando quieras." });
    const [c] = consentimientosDe();
    expect(c).toMatchObject({
      ownerUid: UID,
      tipo: "sii_archivo",
      institucion: INSTITUCION_SII.rcv_archivo,
      datos: ["documentos_tributarios", "rut_contrapartes"],
      finalidad: "Ver tus cuentas, deudas y vencimientos tributarios en kuadrAI.",
      vigenteHasta: "2027-11-15",
      estado: "autorizado",
      otorgadoEn: T0,
    });
    expect(h.fs.commits).toHaveLength(1);
    expect(new Set(h.fs.commits[0]!.map((w) => w.col))).toEqual(new Set(["consents", "audit", "auditHeads"]));
    expect(auditoria()[0]).toMatchObject({
      accion: "consentimiento.otorgar",
      resultado: "ok",
      recurso: { coleccion: "consents", id: c!.id },
      motivo: "tipo=sii_archivo origen=rcv_archivo meses=12 hasta=2027-11-15",
    });
    expect(cadenaValida()).toBe(true);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("la demo se registra con la institución «SII demo»", async () => {
    await decidirConsentimientoSii(null, fd({ decision: "aceptar", origen: "mock", meses: "3" }));
    expect(consentimientosDe()[0]).toMatchObject({ institucion: "SII demo", vigenteHasta: "2027-02-15" });
  });

  it("aceptar sin plazo o con más de 36 meses se rechaza sin escribir", async () => {
    for (const campos of [{ decision: "aceptar", origen: "mock" } as Record<string, string>, { decision: "aceptar", origen: "mock", meses: "48" }, { decision: "quizas", origen: "mock" }]) {
      const r = await decidirConsentimientoSii(null, fd(campos));
      expect(r.ok).toBe(false);
    }
    expect(h.fs.commits).toHaveLength(0);
  });

  it("no aceptar queda registrado como rechazado (sin acceso) y auditado", async () => {
    const r = await decidirConsentimientoSii(null, fd({ decision: "rechazar", origen: "mock" }));
    expect(r).toEqual({ ok: true, mensaje: "Listo, no aceptaste. No traeremos ningún dato del SII." });
    expect(consentimientosDe()[0]).toMatchObject({ estado: "rechazado" });
    expect(consentimientosDe()[0]!.otorgadoEn).toBeUndefined();
    expect(auditoria()[0]).toMatchObject({ accion: "consentimiento.rechazar", motivo: "tipo=sii_archivo origen=mock" });
  });

  it("aceptar con uno vigente no duplica", async () => {
    sembrarConsentimiento(h.fs, UID, "mock", { vigenteHasta: "2027-01-31" });
    const r = await decidirConsentimientoSii(null, fd({ decision: "aceptar", origen: "mock", meses: "12" }));
    expect(r.mensaje).toBe("Ya tenías autorizado el acceso hasta el 31-01-2027. Puedes revocarlo cuando quieras.");
    expect(consentimientosDe()).toHaveLength(1);
    expect(auditoria()).toHaveLength(0);
  });

  it("rechazar con uno vigente no crea otro documento: hay que revocar", async () => {
    sembrarConsentimiento(h.fs, UID, "mock", { vigenteHasta: "2027-01-31" });
    const r = await decidirConsentimientoSii(null, fd({ decision: "rechazar", origen: "mock" }));
    expect(r).toEqual({ ok: false, mensaje: "Ya tienes un acceso autorizado. Para dejar de autorizarlo, revócalo." });
    expect(consentimientosDe()).toHaveLength(1);
    expect(auditoria()).toHaveLength(0);
  });
});

describe("rechazos acumulados no ocultan el consentimiento vigente (límite de 100)", () => {
  it("con 150 rechazos, revocar igual encuentra y revoca el autorizado", async () => {
    for (let i = 0; i < 150; i++) {
      sembrarConsentimiento(h.fs, UID, "mock", { id: `cons-rech-${i}`, estado: "rechazado", otorgadoEn: undefined });
    }
    sembrarConsentimiento(h.fs, UID, "mock");
    const r = await revocarConsentimientoSii(null, fd({ origen: "mock", confirmar: "si" }));
    expect(r.ok).toBe(true);
    expect(h.fs.leer("consents", `cons-${UID}-mock`)).toMatchObject({ estado: "revocado" });
    expect(auditoria()[0]!.motivo).toBe("tipo=sii_archivo origen=mock revocados=1");
  });
});

describe("hayImportados", () => {
  it("detecta lo importado del dueño por origen, aunque no haya consentimiento", async () => {
    const { hayImportados } = await import("./consentimiento-servidor");
    expect(await hayImportados(UID, "mock")).toBe(false);
    h.fs.sembrar("taxDocuments", "tax-camila-b001", documento("tax-camila-b001", UID, "mock"));
    h.fs.sembrar("taxDocuments", "rcv_archivo-ajeno", documento("rcv_archivo-ajeno", OTRO, "rcv_archivo"));
    expect(await hayImportados(UID, "mock")).toBe(false);
    expect(await hayImportados(UID, "rcv_archivo")).toBe(false);
    h.fs.sembrar("obligations", "mock-obl-111", obligacion("mock-obl-111", UID));
    expect(await hayImportados(UID, "mock")).toBe(true);
    h.fs.sembrar("taxDocuments", "rcv_archivo-ccc", documento("rcv_archivo-ccc", UID, "rcv_archivo"));
    expect(await hayImportados(UID, "rcv_archivo")).toBe(true);
  });
});

describe("revocarConsentimientoSii", () => {
  function sembrarEscenario() {
    sembrarConsentimiento(h.fs, UID, "mock");
    sembrarConsentimiento(h.fs, UID, "rcv_archivo");
    sembrarConsentimiento(h.fs, OTRO, "mock");
    // Del dueño: importados por la demo, por el RCV y del seed (no importados).
    h.fs.sembrar("taxDocuments", "mock-aaa", documento("mock-aaa", UID, "mock"));
    h.fs.sembrar("taxDocuments", "mock-bbb", documento("mock-bbb", UID, "mock"));
    h.fs.sembrar("taxDocuments", "rcv_archivo-ccc", documento("rcv_archivo-ccc", UID, "rcv_archivo"));
    h.fs.sembrar("taxDocuments", "tax-camila-b001", documento("tax-camila-b001", UID, "mock"));
    h.fs.sembrar("obligations", "mock-obl-111", obligacion("mock-obl-111", UID));
    h.fs.sembrar("obligations", "obl-camila-f29", obligacion("obl-camila-f29", UID));
    // De otro dueño, con los mismos prefijos.
    h.fs.sembrar("taxDocuments", "mock-zzz", documento("mock-zzz", OTRO, "mock"));
    h.fs.sembrar("obligations", "mock-obl-999", obligacion("mock-obl-999", OTRO));
  }

  it("sin sesión rechaza y no escribe", async () => {
    sembrarEscenario();
    h.sesion = null;
    await expect(revocarConsentimientoSii(null, fd({ origen: "mock", confirmar: "si" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });

  it("sin confirmación explícita no hace nada", async () => {
    sembrarEscenario();
    const r = await revocarConsentimientoSii(null, fd({ origen: "mock" }));
    expect(r.ok).toBe(false);
    expect(h.fs.commits).toHaveLength(0);
  });

  it("revocar la demo: marca revocado y borra solo lo importado por la demo de ese dueño", async () => {
    sembrarEscenario();
    const r = await revocarConsentimientoSii(null, fd({ origen: "mock", confirmar: "si" }));
    expect(r).toEqual({ ok: true, mensaje: "Revocaste el acceso. Borramos 2 documentos y 1 obligaciones importados." });

    expect(h.fs.leer("consents", `cons-${UID}-mock`)).toMatchObject({ estado: "revocado", revocadoEn: T0, actualizadoEn: T0 });
    // El del RCV y el de otro dueño siguen vigentes.
    expect(h.fs.leer("consents", `cons-${UID}-rcv_archivo`)).toMatchObject({ estado: "autorizado" });
    expect(h.fs.leer("consents", `cons-${OTRO}-mock`)).toMatchObject({ estado: "autorizado" });

    expect(Object.keys(h.fs.docs("taxDocuments")).sort()).toEqual(["mock-zzz", "rcv_archivo-ccc", "tax-camila-b001"]);
    expect(Object.keys(h.fs.docs("obligations")).sort()).toEqual(["mock-obl-999", "obl-camila-f29"]);

    const ev = auditoria();
    expect(ev.map((e) => [e.accion, e.motivo])).toEqual([
      ["consentimiento.revocar", "tipo=sii_archivo origen=mock revocados=1"],
      ["consentimiento.revocar", "origen=mock documentos_borrados=2 obligaciones_borradas=1"],
    ]);
    expect(JSON.stringify(ev)).not.toContain("Comercial Los Boldos");
    expect(auditoria(OTRO)).toHaveLength(0);
    expect(cadenaValida()).toBe(true);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("revocar el RCV: borra solo los documentos del RCV de ese dueño y no toca obligaciones", async () => {
    sembrarEscenario();
    h.fs.sembrar("taxDocuments", "rcv_archivo-ajeno", documento("rcv_archivo-ajeno", OTRO, "rcv_archivo"));
    const r = await revocarConsentimientoSii(null, fd({ origen: "rcv_archivo", confirmar: "si" }));
    expect(r).toEqual({ ok: true, mensaje: "Revocaste el acceso. Borramos 1 documentos importados." });
    expect(h.fs.docs("taxDocuments")["rcv_archivo-ccc"]).toBeUndefined();
    expect(h.fs.docs("taxDocuments")["rcv_archivo-ajeno"]).toBeDefined();
    expect(Object.keys(h.fs.docs("obligations"))).toHaveLength(3);
    expect(h.fs.leer("consents", `cons-${UID}-mock`)).toMatchObject({ estado: "autorizado" });
  });

  it("borra en lotes de 400 o menos por transacción", async () => {
    sembrarConsentimiento(h.fs, UID, "mock");
    for (let i = 0; i < 850; i++) h.fs.sembrar("taxDocuments", `mock-${String(i).padStart(4, "0")}`, documento(`mock-${i}`, UID, "mock"));
    const r = await revocarConsentimientoSii(null, fd({ origen: "mock", confirmar: "si" }));
    expect(r.mensaje).toMatch(/Borramos 850 documentos/);
    const lotes = h.fs.commits.filter((c) => c.some((w) => w.op === "delete"));
    expect(lotes.map((l) => l.length)).toEqual([400, 400, 50]);
    expect(lotes.every((l) => l.every((w) => w.enTransaccion))).toBe(true);
    expect(h.fs.docs("taxDocuments")).toEqual({});
  });

  it("después de revocar, ya no se puede importar", async () => {
    sembrarEscenario();
    await revocarConsentimientoSii(null, fd({ origen: "mock", confirmar: "si" }));
    vi.stubEnv("KUADRAI_SII_ADAPTER", "");
    const { sincronizarSii } = await import("./acciones");
    const r = await sincronizarSii();
    expect(r.ok).toBe(false);
    expect(Object.keys(h.fs.docs("taxDocuments")).filter((id) => id.startsWith("mock-") && h.fs.leer("taxDocuments", id)?.ownerUid === UID)).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("revocar sin consentimiento vigente igual borra lo importado y lo audita", async () => {
    h.fs.sembrar("taxDocuments", "mock-aaa", documento("mock-aaa", UID, "mock"));
    const r = await revocarConsentimientoSii(null, fd({ origen: "mock", confirmar: "si" }));
    expect(r.ok).toBe(true);
    expect(h.fs.docs("taxDocuments")).toEqual({});
    expect(auditoria()[0]!.motivo).toBe("tipo=sii_archivo origen=mock revocados=0");
  });
});
