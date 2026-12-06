/**
 * Tests de la escritura transaccional de documentos (`guardarEnTransaccion`)
 * y del límite de frecuencia (`consumirLimite`) con Firestore en memoria y el
 * registrador REAL de auditoría.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { MockSiiAdapter } from "@kuadrai/integrations/sii";
import type { AuditEvent, DocumentoSii, ObligacionSii } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";
import { sembrarConsentimiento } from "./consentimiento-prueba";
import { idDocumentoSii, idObligacionSii } from "./ids";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));

const { guardarEnTransaccion, consumirLimite } = await import("./guardar");

const UID = "u-camila";
const T0 = 1_780_000_000_000;
const AUD = { accion: "sii.sincronizar", recursoId: "sii-mock", consentimiento: "mock" as const, motivo: (c: { documentosNuevos: number }) => `nuevos=${c.documentosNuevos}` };

let documentos: DocumentoSii[];
let obligaciones: ObligacionSii[];
const aGuardarDocs = () => documentos.map((d) => ({ id: idDocumentoSii(UID, d), documento: d }));
const aGuardarObl = () => obligaciones.map((o) => ({ id: idObligacionSii(UID, "mock", o), obligacion: o }));
const auditoria = () => (Object.values(h.fs.docs("audit")) as unknown as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));

beforeAll(async () => {
  const sii = new MockSiiAdapter({ latenciaMs: 0, hoy: "2026-11-15", perfil: "pyme" });
  const consulta = { uid: UID, desde: "2026-10-01", hasta: "2026-11-30", direccion: "todos" as const };
  documentos = (await sii.listarDocumentos(consulta)).slice(0, 5);
  obligaciones = (await sii.listarObligaciones(consulta)).slice(0, 3);
});

beforeEach(() => {
  h.fs = crearFirestoreMemoria();
  sembrarConsentimiento(h.fs, UID, "mock");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});

describe("guardarEnTransaccion", () => {
  it("escribe documentos, obligaciones y auditoría en una sola transacción", async () => {
    const c = await guardarEnTransaccion(UID, aGuardarDocs(), aGuardarObl(), AUD);
    expect(c).toEqual({ documentosNuevos: documentos.length, documentosActualizados: 0, obligacionesNuevas: obligaciones.length, obligacionesActualizadas: 0 });
    expect(h.fs.commits).toHaveLength(1);
    expect(Object.keys(h.fs.docs("taxDocuments"))).toHaveLength(documentos.length);
    expect(Object.keys(h.fs.docs("obligations"))).toHaveLength(obligaciones.length);
    const ev = auditoria();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ ownerUid: UID, accion: "sii.sincronizar", resultado: "ok", motivo: `nuevos=${documentos.length}`, recurso: { coleccion: "taxDocuments", id: "sii-mock" } });
  });

  it("es idempotente: repetir no crea duplicados, conserva creadoEn y la cadena verifica", async () => {
    await guardarEnTransaccion(UID, aGuardarDocs(), aGuardarObl(), AUD);
    const primera = h.fs.docs("taxDocuments");
    vi.setSystemTime(T0 + 5000);
    const c = await guardarEnTransaccion(UID, aGuardarDocs(), aGuardarObl(), AUD);
    expect(c).toEqual({ documentosNuevos: 0, documentosActualizados: documentos.length, obligacionesNuevas: 0, obligacionesActualizadas: obligaciones.length });
    const segunda = h.fs.docs("taxDocuments");
    expect(Object.keys(segunda).sort()).toEqual(Object.keys(primera).sort());
    for (const [id, d] of Object.entries(segunda)) {
      const { actualizadoEn, ...resto } = d;
      const { actualizadoEn: antes, ...restoAntes } = primera[id]!;
      expect(resto).toEqual(restoAntes);
      expect([antes, actualizadoEn]).toEqual([T0, T0 + 5000]);
    }
    const ev = auditoria();
    expect(ev).toHaveLength(2);
    const cabeza = h.fs.leer("auditHeads", UID) as { hash: string; n: number };
    expect(cabeza.n).toBe(2);
    expect(verificarCadena(ev, { cabezaEsperada: cabeza.hash }).ok).toBe(true);
  });

  it("si un documento ya es de otro dueño, aborta todo (ni documentos, ni obligaciones, ni auditoría)", async () => {
    const docs = aGuardarDocs();
    const ajeno = docs.at(-1)!;
    h.fs.sembrar("taxDocuments", ajeno.id, { ownerUid: "u-otra", estadoPago: "pagado", creadoEn: 1 });
    await expect(guardarEnTransaccion(UID, docs, aGuardarObl(), AUD)).rejects.toThrow("Conflicto de id con otro dueño");
    expect(h.fs.commits).toHaveLength(0);
    expect(Object.keys(h.fs.docs("taxDocuments"))).toEqual([ajeno.id]);
    expect(h.fs.leer("taxDocuments", ajeno.id)).toMatchObject({ ownerUid: "u-otra" });
    expect(h.fs.docs("obligations")).toEqual({});
    expect(h.fs.docs("audit")).toEqual({});
  });

  it("si una obligación ya es de otro dueño, también aborta todo", async () => {
    const obls = aGuardarObl();
    h.fs.sembrar("obligations", obls[0]!.id, { ownerUid: "u-otra" });
    await expect(guardarEnTransaccion(UID, aGuardarDocs(), obls, AUD)).rejects.toThrow("Conflicto de id con otro dueño");
    expect(h.fs.docs("taxDocuments")).toEqual({});
    expect(h.fs.docs("audit")).toEqual({});
  });

  it("conserva estadoPago y una obligación pagada sigue pagada", async () => {
    await guardarEnTransaccion(UID, aGuardarDocs(), aGuardarObl(), AUD);
    const d = aGuardarDocs()[0]!;
    const o = aGuardarObl()[0]!;
    h.fs.sembrar("taxDocuments", d.id, { ...h.fs.leer("taxDocuments", d.id), estadoPago: "anulado" });
    h.fs.sembrar("obligations", o.id, { ...h.fs.leer("obligations", o.id), estado: "pagada" });
    await guardarEnTransaccion(UID, aGuardarDocs(), aGuardarObl(), AUD);
    expect(h.fs.leer("taxDocuments", d.id)).toMatchObject({ estadoPago: "anulado" });
    expect(h.fs.leer("obligations", o.id)).toMatchObject({ estado: "pagada" });
  });

  it("sin documentos ni obligaciones solo registra la auditoría", async () => {
    const c = await guardarEnTransaccion(UID, [], [], AUD);
    expect(c).toEqual({ documentosNuevos: 0, documentosActualizados: 0, obligacionesNuevas: 0, obligacionesActualizadas: 0 });
    expect(h.fs.commits).toHaveLength(1);
    expect(h.fs.commits[0]!.map((w) => w.col).sort()).toEqual(["audit", "auditHeads"]);
  });

  it.each([
    ["sin ningún consentimiento", () => h.fs.sembrar("consents", "cons-u-camila-mock", { ownerUid: "nadie" })],
    ["consentimiento revocado", () => sembrarConsentimiento(h.fs, UID, "mock", { estado: "revocado", revocadoEn: 2 })],
    ["consentimiento rechazado", () => sembrarConsentimiento(h.fs, UID, "mock", { estado: "rechazado" })],
    ["consentimiento vencido", () => sembrarConsentimiento(h.fs, UID, "mock", { vigenteHasta: "2020-01-01" })],
    ["consentimiento de otro dueño", () => {
      sembrarConsentimiento(h.fs, UID, "mock", { estado: "revocado" });
      sembrarConsentimiento(h.fs, "u-otra", "mock");
    }],
    ["consentimiento de otro origen (RCV)", () => {
      sembrarConsentimiento(h.fs, UID, "mock", { estado: "revocado" });
      sembrarConsentimiento(h.fs, UID, "rcv_archivo");
    }],
  ])("%s: aborta sin escribir documentos, obligaciones ni auditoría", async (_caso, preparar) => {
    preparar();
    await expect(guardarEnTransaccion(UID, aGuardarDocs(), aGuardarObl(), AUD)).rejects.toMatchObject({ name: "SinConsentimientoError" });
    expect(h.fs.commits).toHaveLength(0);
    expect(h.fs.docs("taxDocuments")).toEqual({});
    expect(h.fs.docs("obligations")).toEqual({});
    expect(h.fs.docs("audit")).toEqual({});
  });

  it("si la transacción no confirma, no queda nada escrito", async () => {
    h.fs.fallarProximoCommit();
    await expect(guardarEnTransaccion(UID, aGuardarDocs(), aGuardarObl(), AUD)).rejects.toThrow("ABORTED");
    expect(h.fs.docs("taxDocuments")).toEqual({});
    expect(h.fs.docs("audit")).toEqual({});
  });
});

describe("consumirLimite", () => {
  it("cuenta por acción con merge y sin pisar otros campos", async () => {
    h.fs.sembrar("rateLimits", UID, { crearCobro: { ventanaInicio: 1, n: 4 } });
    expect(await consumirLimite(UID, "siiSync")).toMatchObject({ permitido: true });
    expect(await consumirLimite(UID, "rcvUpload")).toMatchObject({ permitido: true });
    expect(h.fs.leer("rateLimits", UID)).toEqual({
      crearCobro: { ventanaInicio: 1, n: 4 },
      siiSync: { ventanaInicio: T0, n: 1 },
      rcvUpload: { ventanaInicio: T0, n: 1 },
    });
  });

  it("si no se permite, no escribe", async () => {
    await consumirLimite(UID, "siiSync");
    const commits = h.fs.commits.length;
    vi.setSystemTime(T0 + 10_000);
    expect(await consumirLimite(UID, "siiSync")).toEqual({ permitido: false, siguiente: { ventanaInicio: T0, n: 1 }, reintentarEnMs: 20_000 });
    expect(h.fs.commits.length).toBe(commits + 1);
    expect(h.fs.commits.at(-1)).toEqual([]);
  });

  it("estado corrupto: abre una ventana nueva", async () => {
    h.fs.sembrar("rateLimits", UID, { siiSync: "basura" });
    expect(await consumirLimite(UID, "siiSync")).toMatchObject({ permitido: true, siguiente: { ventanaInicio: T0, n: 1 } });
  });
});
