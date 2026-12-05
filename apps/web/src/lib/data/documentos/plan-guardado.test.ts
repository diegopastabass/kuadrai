import { describe, expect, it } from "vitest";
import type { DocumentoSii, ObligacionSii, SealedBox } from "@kuadrai/shared";
import { evaluarLimite, LIMITES_DOCUMENTOS, mensajeEspera } from "./limite";
import { ConflictoDeDuenoError, planificarGuardado, type SnapshotPrevio } from "./plan-guardado";

const UID = "uid-1";
const T0 = 1_780_000_000_000;

const documento: DocumentoSii = {
  tipo: { clase: "dte", codigo: 33 },
  direccion: "emitido",
  folio: "1201",
  fechaEmision: "2026-11-10",
  contraparteNombre: "Comercial Los Boldos Ltda.",
  neto: 100_000,
  iva: 19_000,
  exento: 0,
  total: 119_000,
  moneda: "CLP",
  estadoPago: "pendiente",
  origen: "mock",
};
const obligacion: ObligacionSii = {
  tipo: "F29",
  descripcion: "IVA del período 2026-10",
  periodo: "2026-10",
  vencimiento: "2026-11-20",
  monto: 50_000,
  estado: "pendiente",
  fuente: "sii.cl (demo)",
};

/** Snapshot simulado a partir de lo que quedó guardado (como `tx.getAll`). */
const snap = (datos?: Record<string, unknown>): SnapshotPrevio => ({ exists: datos !== undefined, get: (c) => datos?.[c] });
const inexistente = snap();

describe("planificarGuardado", () => {
  it("crea con ownerUid, ids y timestamps, y valida con los esquemas compartidos", () => {
    const p = planificarGuardado(UID, [{ id: "mock-a", documento }], [{ id: "mock-obl-a", obligacion }], [inexistente], [inexistente], T0);
    expect(p.documentos[0]).toMatchObject({ id: "mock-a", ownerUid: UID, creadoEn: T0, actualizadoEn: T0, estadoPago: "pendiente" });
    expect(p.obligaciones[0]).toMatchObject({ id: "mock-obl-a", ownerUid: UID, creadoEn: T0 });
    expect(p.conteo).toEqual({ documentosNuevos: 1, documentosActualizados: 0, obligacionesNuevas: 1, obligacionesActualizadas: 0 });
  });

  it("aborta si el id ya existe con otro dueño (documento u obligación)", () => {
    const ajeno = snap({ ownerUid: "otro-uid", estadoPago: "pagado", creadoEn: 1 });
    expect(() => planificarGuardado(UID, [{ id: "mock-a", documento }], [], [ajeno], [], T0)).toThrow(ConflictoDeDuenoError);
    expect(() => planificarGuardado(UID, [], [{ id: "mock-obl-a", obligacion }], [], [ajeno], T0)).toThrow(ConflictoDeDuenoError);
  });

  it("conserva estadoPago y creadoEn ya registrados; una obligación pagada sigue pagada", () => {
    const p = planificarGuardado(
      UID,
      [{ id: "mock-a", documento }],
      [{ id: "mock-obl-a", obligacion: { ...obligacion, estado: "vencida" } }],
      [snap({ ownerUid: UID, estadoPago: "pagado", creadoEn: 42 })],
      [snap({ ownerUid: UID, estado: "pagada", creadoEn: 43 })],
      T0,
    );
    expect(p.documentos[0]).toMatchObject({ estadoPago: "pagado", creadoEn: 42, actualizadoEn: T0 });
    expect(p.obligaciones[0]).toMatchObject({ estado: "pagada", creadoEn: 43 });
    expect(p.conteo.documentosActualizados).toBe(1);
  });

  it("ignora un estadoPago previo inválido y usa el del conector", () => {
    const p = planificarGuardado(UID, [{ id: "mock-a", documento }], [], [snap({ ownerUid: UID, estadoPago: "regalado", creadoEn: "x" })], [], T0);
    expect(p.documentos[0]).toMatchObject({ estadoPago: "pendiente", creadoEn: T0 });
  });

  it("es idempotente: aplicar el plan sobre su propio resultado deja los mismos datos", () => {
    const primero = planificarGuardado(UID, [{ id: "mock-a", documento }], [{ id: "mock-obl-a", obligacion }], [inexistente], [inexistente], T0);
    const segundo = planificarGuardado(
      UID,
      [{ id: "mock-a", documento }],
      [{ id: "mock-obl-a", obligacion }],
      [snap(primero.documentos[0])],
      [snap(primero.obligaciones[0])],
      T0 + 5_000,
    );
    expect(segundo.documentos).toEqual(primero.documentos.map((d) => ({ ...d, actualizadoEn: T0 + 5_000 })));
    expect(segundo.obligaciones).toEqual(primero.obligaciones.map((o) => ({ ...o, actualizadoEn: T0 + 5_000 })));
    expect(segundo.conteo).toEqual({ documentosNuevos: 0, documentosActualizados: 1, obligacionesNuevas: 0, obligacionesActualizadas: 1 });
  });

  it("guarda el RUT solo sellado y con blind index", () => {
    const sealed: SealedBox = { v: 1, ct: "Y3Q=", iv: "aXY=", tag: "dGFn", wrappedDek: "ZGVr", kmsKeyVersion: "local-1" };
    const p = planificarGuardado(UID, [{ id: "rcv-a", documento: { ...documento, origen: "rcv_archivo" }, rut: { sealed, index: "a".repeat(64) } }], [], [inexistente], [], T0);
    expect(p.documentos[0]).toMatchObject({ rutSealed: sealed, rutIndex: "a".repeat(64) });
  });
});

describe("evaluarLimite", () => {
  const sync = LIMITES_DOCUMENTOS.siiSync;
  const rcv = LIMITES_DOCUMENTOS.rcvUpload;

  it("sincronización: 1 cada 30 s", () => {
    const a = evaluarLimite(undefined, T0, sync);
    expect(a).toEqual({ permitido: true, siguiente: { ventanaInicio: T0, n: 1 }, reintentarEnMs: 0 });
    const b = evaluarLimite(a.siguiente, T0 + 10_000, sync);
    expect(b).toEqual({ permitido: false, siguiente: a.siguiente, reintentarEnMs: 20_000 });
    expect(evaluarLimite(a.siguiente, T0 + 30_000, sync).permitido).toBe(true);
  });

  it("subidas: 10 por hora", () => {
    let estado: unknown;
    for (let i = 0; i < 10; i++) {
      const r = evaluarLimite(estado, T0 + i * 1000, rcv);
      expect(r.permitido).toBe(true);
      estado = r.siguiente;
    }
    const once = evaluarLimite(estado, T0 + 60_000, rcv);
    expect(once.permitido).toBe(false);
    expect(once.reintentarEnMs).toBe(3_600_000 - 60_000);
    expect(evaluarLimite(estado, T0 + 3_600_000, rcv)).toMatchObject({ permitido: true, siguiente: { n: 1 } });
  });

  it("estado corrupto o reloj hacia atrás reinician la ventana", () => {
    expect(evaluarLimite({ ventanaInicio: "x", n: 99 }, T0, sync).permitido).toBe(true);
    expect(evaluarLimite({ ventanaInicio: T0 + 10_000, n: 1 }, T0, sync).permitido).toBe(true);
  });

  it("mensaje amable en segundos o minutos", () => {
    expect(mensajeEspera(20_000)).toBe("Espera un momento: podrás intentarlo de nuevo en 20 segundos.");
    expect(mensajeEspera(3_540_000)).toMatch(/en 59 minutos\.$/);
    expect(mensajeEspera(61_000)).toMatch(/en 2 minutos\.$/);
  });
});
