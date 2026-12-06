/**
 * Alertas de compras sospechosas con retención interna (T-42), con Firestore en
 * memoria y la auditoría REAL. Solo se reemplazan la sesión, el Admin SDK y
 * `next/cache`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { AlertSchema, COLLECTIONS, type Alert, type AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-paula", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
  refresh: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Falertas" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));

const { analizarMovimientos, responderAlerta, levantarRetencion, revisarAlertaPagoDoble } = await import("./acciones");
const { registrarAlertaPagoDoble, idAlertaPagoDoble } = await import("./pago-doble");
const { etiquetaEstadoAlerta } = await import("./esquemas");
const { hayRetencionActiva, listarAlertas, idAlertaCompra } = await import("./consultas");

const UID = "u-paula";
const OTRO = "u-intruso";
const T0 = Date.parse("2026-12-05T15:00:00Z"); // 12:00 en Santiago
const DIA = 86_400_000;

const fecha = (diasAtras: number) => new Date(T0 - diasAtras * DIA).toISOString().slice(0, 10);

function movimiento(id: string, owner: string, diasAtras: number, monto: number, glosa: string, categoria?: string): Datos {
  return {
    id,
    ownerUid: owner,
    creadoEn: T0 - diasAtras * DIA,
    actualizadoEn: T0 - diasAtras * DIA,
    fecha: fecha(diasAtras),
    monto,
    glosaEnmascarada: glosa,
    banco: "Banco Demo",
    cartolaId: `cartola-${owner}`,
    ...(categoria ? { categoria } : {}),
    estado: "sin_conciliar",
  };
}

function mandato(id: string, owner: string, extra: Datos = {}): Datos {
  return {
    id,
    ownerUid: owner,
    creadoEn: T0 - 30 * DIA,
    actualizadoEn: T0 - 30 * DIA,
    operaciones: ["aceptar_cobro"],
    contraparteIds: ["cp-1"],
    maxPorOperacion: 100_000,
    maxTotal: 500_000,
    usadoTotal: 0,
    vigenteHasta: "2027-03-31",
    proposito: "Demo",
    firma: "demo.firma.placeholder",
    estado: "vigente",
    textoLegible: "Demo",
    ...extra,
  };
}

/** Seis meses de calzado y supermercado (50–100 mil al mes) + compras sospechosas recientes. */
function sembrarMovimientos(owner: string, sospechosas: Array<[string, number, number]> = [["mov-2m", 3, 2_000_000]]) {
  for (let k = 1; k <= 6; k++) {
    h.fs.sembrar(COLLECTIONS.bankMovements, `${owner}-zap-${k}`, movimiento(`${owner}-zap-${k}`, owner, 30 * k + 2, -(40_000 + k * 2_000), "COMPRA TARJETA ZAPATERIA DEMO", "calzado"));
    h.fs.sembrar(COLLECTIONS.bankMovements, `${owner}-sup-${k}`, movimiento(`${owner}-sup-${k}`, owner, 30 * k + 10, -(25_000 + k * 1_000), "COMPRA TARJETA SUPERMERCADO DEMO", "supermercado"));
  }
  h.fs.sembrar(COLLECTIONS.bankMovements, `${owner}-abono`, movimiento(`${owner}-abono`, owner, 2, 3_000_000, "TRANSF DE CLIENTE ***-5"));
  for (const [id, dias, monto] of sospechosas) {
    h.fs.sembrar(COLLECTIONS.bankMovements, id, movimiento(id, owner, dias, -monto, `COMPRA TARJETA TIENDA NUEVA ${id}`, "electronica"));
  }
}

const alertasDe = (owner: string) => Object.values(h.fs.docs(COLLECTIONS.alerts)).filter((a) => a.ownerUid === owner) as Alert[];
const estadoMandato = (id: string) => h.fs.leer(COLLECTIONS.mandates, id)?.estado;
/** Lotes con al menos una escritura (una transacción que solo lee confirma un lote vacío). */
const escrituras = () => h.fs.commits.filter((l) => l.some((w) => w.col !== COLLECTIONS.rateLimits)).length;
/** Avanza el reloj lo justo para salir del límite de 1 análisis cada 30 s. */
const pasar30s = () => vi.setSystemTime(Date.now() + 31_000);
const eventos = () => (Object.values(h.fs.docs(COLLECTIONS.audit)) as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  h.fs = crearFirestoreMemoria();
  h.sesion = { uid: UID, roles: ["freelancer"] };
  h.refresh.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sin sesión", () => {
  it("todas las acciones y consultas exigen sesión y no escriben nada", async () => {
    sembrarMovimientos(UID);
    h.sesion = null;
    await expect(analizarMovimientos()).rejects.toThrow("NEXT_REDIRECT");
    await expect(responderAlerta({ alertId: idAlertaCompra(UID, "mov-2m"), respuesta: "fui_yo" })).rejects.toThrow("NEXT_REDIRECT");
    await expect(levantarRetencion({ alertId: idAlertaCompra(UID, "mov-2m"), confirmoContactoConBanco: true })).rejects.toThrow("NEXT_REDIRECT");
    await expect(hayRetencionActiva(UID)).rejects.toThrow("NEXT_REDIRECT");
    await expect(listarAlertas(UID)).rejects.toThrow("NEXT_REDIRECT");
    expect(escrituras()).toBe(0);
  });
});

describe("analizarMovimientos", () => {
  it("crea la alerta con retención, suspende los mandatos vigentes y audita en la misma transacción", async () => {
    sembrarMovimientos(UID);
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", mandato("mdt-1", UID));
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-rev", mandato("mdt-rev", UID, { estado: "revocado" }));
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-otro", mandato("mdt-otro", OTRO));

    const r = await analizarMovimientos();
    expect(r.ok).toBe(true);
    const [alerta] = alertasDe(UID);
    expect(alerta).toBeDefined();
    expect(AlertSchema.parse(alerta)).toBeTruthy();
    expect(alerta!.id).toBe(idAlertaCompra(UID, "mov-2m"));
    expect(alerta!).toMatchObject({ tipo: "compra_sospechosa", severidad: "alta", estado: "abierta" });
    expect(alerta!.retencion).toMatchObject({ activa: true, desde: T0, alcance: ["mandatos", "pagos_preparados", "cobros_automaticos"], mandatosSuspendidos: ["mdt-1"] });
    expect(alerta!.evidencia).toMatchObject({ movimientoId: "mov-2m", monto: 2_000_000 });
    expect(alerta!.resumen).toMatch(/veces lo que sueles gastar/);
    expect(estadoMandato("mdt-1")).toBe("suspendido");
    expect(estadoMandato("mdt-rev")).toBe("revocado");
    expect(estadoMandato("mdt-otro")).toBe("vigente");

    // Alerta, mandato y auditoría en un único lote.
    const lote = h.fs.commits.at(-1)!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set([COLLECTIONS.alerts, COLLECTIONS.mandates, COLLECTIONS.audit, COLLECTIONS.auditHeads]));
    expect(lote.every((w) => w.enTransaccion)).toBe(true);

    const evs = eventos();
    expect(evs.map((e) => e.accion)).toEqual(["riesgo.alerta_crear", "mandato.suspender"]);
    // Motivo solo con códigos y números: sin glosa, sin monto.
    expect(evs[0]!.motivo).toMatch(/^reglas=[a-z_,]+;severidad=alta;multiploX100=\d+;mesesHistoria=6;mandatosSuspendidos=1$/);
    expect(JSON.stringify(evs)).not.toContain("TIENDA");
    expect(await hayRetencionActiva(UID)).toBe(true);
    expect(h.refresh).toHaveBeenCalled();
  });

  it("no duplica: analizar dos veces deja una sola alerta y una sola auditoría de creación", async () => {
    sembrarMovimientos(UID);
    await analizarMovimientos();
    const commits = escrituras();
    pasar30s();
    const r = await analizarMovimientos();
    expect(r).toMatchObject({ ok: true, mensaje: expect.stringMatching(/no hay compras raras nuevas/) });
    expect(alertasDe(UID)).toHaveLength(1);
    expect(escrituras()).toBe(commits);
    expect(eventos().filter((e) => e.accion === "riesgo.alerta_crear")).toHaveLength(1);
  });

  it("solo analiza los movimientos del dueño de la sesión", async () => {
    sembrarMovimientos(OTRO, [["mov-ajeno", 3, 2_000_000]]);
    const r = await analizarMovimientos();
    expect(r).toMatchObject({ ok: true, mensaje: expect.stringMatching(/no encontramos/) });
    expect(Object.keys(h.fs.docs(COLLECTIONS.alerts))).toHaveLength(0);
    expect(await hayRetencionActiva(UID)).toBe(false);
  });

  it("hayRetencionActiva rechaza consultar a otro usuario", async () => {
    await expect(hayRetencionActiva(OTRO)).rejects.toThrow("No autorizado");
    await expect(listarAlertas(OTRO)).rejects.toThrow("No autorizado");
  });
});

describe("responderAlerta", () => {
  it("valida la entrada con strictObject e id con regex", async () => {
    sembrarMovimientos(UID);
    await analizarMovimientos();
    const id = idAlertaCompra(UID, "mov-2m");
    const antes = escrituras();
    expect(await responderAlerta({ alertId: id, respuesta: "fui_yo", ownerUid: UID })).toMatchObject({ ok: false });
    expect(await responderAlerta({ alertId: "../alerts/x", respuesta: "fui_yo" })).toMatchObject({ ok: false });
    expect(await responderAlerta({ alertId: id, respuesta: "quizas" })).toMatchObject({ ok: false });
    expect(await responderAlerta(null)).toMatchObject({ ok: false });
    expect(escrituras()).toBe(antes);
  });

  it("alerta ajena: mismo resultado que inexistente y no cambia nada", async () => {
    h.sesion = { uid: OTRO, roles: ["freelancer"] };
    sembrarMovimientos(OTRO, [["mov-ajeno", 3, 2_000_000]]);
    await analizarMovimientos();
    const ajena = idAlertaCompra(OTRO, "mov-ajeno");
    h.sesion = { uid: UID, roles: ["freelancer"] };
    const antes = escrituras();
    const r = await responderAlerta({ alertId: ajena, respuesta: "fui_yo" });
    expect(r).toEqual({ ok: false, mensaje: "No encontramos esa alerta." });
    expect(await responderAlerta({ alertId: idAlertaCompra(UID, "nada"), respuesta: "fui_yo" })).toEqual(r);
    expect(await levantarRetencion({ alertId: ajena, confirmoContactoConBanco: true })).toEqual(r);
    expect(escrituras()).toBe(antes);
    expect(h.fs.leer(COLLECTIONS.alerts, ajena)).toMatchObject({ estado: "abierta", retencion: { activa: true } });
  });

  it("T-45b: rechaza alertas whatsapp_sospechoso y posible_pago_doble aunque el id tenga forma de compra", async () => {
    for (const tipo of ["whatsapp_sospechoso", "posible_pago_doble"] as const) {
      const id = idAlertaCompra(UID, `mov-${tipo}`);
      h.fs.sembrar(
        COLLECTIONS.alerts,
        id,
        AlertSchema.parse({
          id,
          ownerUid: UID,
          creadoEn: T0,
          actualizadoEn: T0,
          tipo,
          severidad: "media",
          estado: "abierta",
          resumen: "Alerta sintética",
          retencion: { activa: false, desde: T0, alcance: ["pagos_preparados"], mandatosSuspendidos: [] },
        } satisfies Alert),
      );
      const antes = escrituras();
      for (const respuesta of ["fui_yo", "no_lo_reconozco"] as const) {
        expect(await responderAlerta({ alertId: id, respuesta })).toEqual({ ok: false, mensaje: "No encontramos esa alerta." });
      }
      expect(escrituras()).toBe(antes);
      expect(h.fs.leer(COLLECTIONS.alerts, id)).toMatchObject({ estado: "abierta", tipo });
    }
  });

  it("fui_yo levanta la retención y reactiva solo los mandatos suspendidos no vencidos de su lista", async () => {
    sembrarMovimientos(UID);
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", mandato("mdt-1", UID));
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-vence", mandato("mdt-vence", UID, { vigenteHasta: fecha(-1) }));
    await analizarMovimientos();
    expect(estadoMandato("mdt-1")).toBe("suspendido");
    expect(estadoMandato("mdt-vence")).toBe("suspendido");

    // Pasa el tiempo: mdt-vence vence; el usuario revoca otro aparte (no se toca si no está suspendido).
    vi.setSystemTime(T0 + 3 * DIA);
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-nuevo-suspendido", mandato("mdt-nuevo-suspendido", UID, { estado: "suspendido" }));
    const id = idAlertaCompra(UID, "mov-2m");
    const r = await responderAlerta({ alertId: id, respuesta: "fui_yo" });
    expect(r).toMatchObject({ ok: true, mensaje: expect.stringMatching(/vuelven a funcionar/) });

    const a = h.fs.leer(COLLECTIONS.alerts, id) as Alert;
    expect(a.estado).toBe("confirmada_por_usuario");
    expect(a.retencion).toMatchObject({ activa: false, hasta: T0 + 3 * DIA });
    expect(a.resueltaEn).toBe(T0 + 3 * DIA);
    expect(estadoMandato("mdt-1")).toBe("vigente");
    expect(estadoMandato("mdt-vence")).toBe("expirado");
    expect(estadoMandato("mdt-nuevo-suspendido")).toBe("suspendido");
    expect(await hayRetencionActiva(UID)).toBe(false);

    const ultimo = eventos().filter((e) => e.accion === "riesgo.alerta_responder");
    expect(ultimo[0]!.motivo).toBe("respuesta=fui_yo;reactivados=1;expirados=1;transferidos=0;retenidoPorOtraAlerta=0");
    // Responder dos veces no vale.
    expect(await responderAlerta({ alertId: id, respuesta: "no_lo_reconozco" })).toMatchObject({ ok: false });
  });

  it("dos alertas abiertas: responder una no reactiva; responder la última sí", async () => {
    sembrarMovimientos(UID, [["mov-a", 4, 2_000_000], ["mov-b", 2, 1_500_000]]);
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", mandato("mdt-1", UID));
    await analizarMovimientos();
    const [ia, ib] = [idAlertaCompra(UID, "mov-a"), idAlertaCompra(UID, "mov-b")];
    expect((h.fs.leer(COLLECTIONS.alerts, ia) as Alert).retencion.mandatosSuspendidos).toEqual(["mdt-1"]);
    expect((h.fs.leer(COLLECTIONS.alerts, ib) as Alert).retencion.mandatosSuspendidos).toEqual([]);

    const r1 = await responderAlerta({ alertId: ia, respuesta: "fui_yo" });
    expect(r1).toMatchObject({ ok: true, mensaje: expect.stringMatching(/otra alerta pendiente/) });
    expect(estadoMandato("mdt-1")).toBe("suspendido");
    // El mandato se transfirió a la alerta que sigue activa.
    expect((h.fs.leer(COLLECTIONS.alerts, ib) as Alert).retencion.mandatosSuspendidos).toEqual(["mdt-1"]);
    expect(eventos().some((e) => e.accion === "riesgo.retencion_transferir" && e.recurso.id === ib)).toBe(true);
    expect(await hayRetencionActiva(UID)).toBe(true);

    await responderAlerta({ alertId: ib, respuesta: "fui_yo" });
    expect(estadoMandato("mdt-1")).toBe("vigente");
    expect(await hayRetencionActiva(UID)).toBe(false);
  });

  it("no_lo_reconozco mantiene la retención; levantarRetencion solo después y con confirmación", async () => {
    sembrarMovimientos(UID);
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", mandato("mdt-1", UID));
    await analizarMovimientos();
    const id = idAlertaCompra(UID, "mov-2m");

    // Antes de "no lo reconozco" no se puede levantar.
    expect(await levantarRetencion({ alertId: id, confirmoContactoConBanco: true })).toMatchObject({ ok: false });

    const r = await responderAlerta({ alertId: id, respuesta: "no_lo_reconozco" });
    expect(r).toMatchObject({ ok: true, mensaje: expect.stringMatching(/banco/) });
    expect(h.fs.leer(COLLECTIONS.alerts, id)).toMatchObject({ estado: "no_reconocida", retencion: { activa: true } });
    expect(estadoMandato("mdt-1")).toBe("suspendido");
    expect(await hayRetencionActiva(UID)).toBe(true);

    // Sin confirmar el contacto con el banco, no.
    expect(await levantarRetencion({ alertId: id })).toMatchObject({ ok: false });
    expect(await levantarRetencion({ alertId: id, confirmoContactoConBanco: "true" })).toMatchObject({ ok: false });

    const l = await levantarRetencion({ alertId: id, confirmoContactoConBanco: true });
    expect(l).toMatchObject({ ok: true });
    expect(h.fs.leer(COLLECTIONS.alerts, id)).toMatchObject({ estado: "no_reconocida", retencion: { activa: false, hasta: T0 } });
    expect(estadoMandato("mdt-1")).toBe("vigente");
    expect(await levantarRetencion({ alertId: id, confirmoContactoConBanco: true })).toMatchObject({ ok: false });
  });
});

describe("auditoría", () => {
  it("la cadena completa verifica y cada cambio quedó con su evento", async () => {
    sembrarMovimientos(UID, [["mov-a", 4, 2_000_000], ["mov-b", 2, 1_500_000]]);
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", mandato("mdt-1", UID));
    await analizarMovimientos();
    await responderAlerta({ alertId: idAlertaCompra(UID, "mov-a"), respuesta: "no_lo_reconozco" });
    await responderAlerta({ alertId: idAlertaCompra(UID, "mov-b"), respuesta: "fui_yo" });
    await levantarRetencion({ alertId: idAlertaCompra(UID, "mov-a"), confirmoContactoConBanco: true });

    const evs = eventos();
    expect(evs.map((e) => e.accion)).toEqual([
      "riesgo.alerta_crear",
      "mandato.suspender",
      "riesgo.alerta_crear",
      "riesgo.alerta_responder",
      "riesgo.alerta_responder",
      "riesgo.retencion_levantar",
      "mandato.reactivar",
    ]);
    const cabeza = h.fs.leer(COLLECTIONS.auditHeads, UID) as { hash: string; n: number };
    expect(cabeza.n).toBe(evs.length);
    expect(verificarCadena(evs, { cabezaEsperada: cabeza.hash }).ok).toBe(true);
    for (const e of evs) expect(e.motivo ?? "").not.toMatch(/TIENDA|COMPRA|\$/);
    expect(estadoMandato("mdt-1")).toBe("vigente");
  });

  it("si la transacción no confirma, no queda alerta, ni mandato suspendido, ni evento", async () => {
    sembrarMovimientos(UID);
    h.fs.sembrar(COLLECTIONS.mandates, "mdt-1", mandato("mdt-1", UID));
    // Falla la transacción de la alerta (la primera es la del límite de frecuencia).
    const original = h.fs.db.runTransaction.bind(h.fs.db);
    let llamadas = 0;
    vi.spyOn(h.fs.db, "runTransaction").mockImplementation(((fn: never) => {
      if (++llamadas === 2) h.fs.fallarProximoCommit();
      return original(fn);
    }) as never);
    await expect(analizarMovimientos()).rejects.toThrow("ABORTED");
    expect(Object.keys(h.fs.docs(COLLECTIONS.alerts))).toHaveLength(0);
    expect(estadoMandato("mdt-1")).toBe("vigente");
    expect(Object.keys(h.fs.docs(COLLECTIONS.audit))).toHaveLength(0);
  });
});

describe("correcciones de auditoría", () => {
  it("A suspende m1, B suspende m2; se resuelve B y luego A: ningún mandato queda suspendido", async () => {
    sembrarMovimientos(UID, [["mov-a", 4, 2_000_000]]);
    h.fs.sembrar(COLLECTIONS.mandates, "m1", mandato("m1", UID));
    await analizarMovimientos();
    // Después aparece m2 vigente y una segunda compra rara.
    h.fs.sembrar(COLLECTIONS.mandates, "m2", mandato("m2", UID));
    h.fs.sembrar(COLLECTIONS.bankMovements, "mov-b", movimiento("mov-b", UID, 2, -1_500_000, "COMPRA TARJETA OTRA TIENDA NUEVA", "electronica"));
    pasar30s();
    await analizarMovimientos();
    const [ia, ib] = [idAlertaCompra(UID, "mov-a"), idAlertaCompra(UID, "mov-b")];
    expect((h.fs.leer(COLLECTIONS.alerts, ia) as Alert).retencion.mandatosSuspendidos).toEqual(["m1"]);
    expect((h.fs.leer(COLLECTIONS.alerts, ib) as Alert).retencion.mandatosSuspendidos).toEqual(["m2"]);

    await responderAlerta({ alertId: ib, respuesta: "fui_yo" });
    expect(estadoMandato("m1")).toBe("suspendido");
    expect(estadoMandato("m2")).toBe("suspendido");
    expect((h.fs.leer(COLLECTIONS.alerts, ia) as Alert).retencion.mandatosSuspendidos).toEqual(["m1", "m2"]);

    await responderAlerta({ alertId: ia, respuesta: "fui_yo" });
    expect(estadoMandato("m1")).toBe("vigente");
    expect(estadoMandato("m2")).toBe("vigente");
    const evs = eventos();
    const cabeza = h.fs.leer(COLLECTIONS.auditHeads, UID) as { hash: string };
    expect(verificarCadena(evs, { cabezaEsperada: cabeza.hash }).ok).toBe(true);
  });

  it("si la transferencia superaría el tope de 100, falla cerrado: no cierra nada", async () => {
    sembrarMovimientos(UID, [["mov-a", 4, 2_000_000]]);
    for (let i = 0; i < 60; i++) h.fs.sembrar(COLLECTIONS.mandates, `a${i}`, mandato(`a${i}`, UID));
    await analizarMovimientos();
    for (let i = 0; i < 60; i++) h.fs.sembrar(COLLECTIONS.mandates, `b${i}`, mandato(`b${i}`, UID));
    h.fs.sembrar(COLLECTIONS.bankMovements, "mov-b", movimiento("mov-b", UID, 2, -1_500_000, "COMPRA TARJETA OTRA TIENDA NUEVA", "electronica"));
    pasar30s();
    await analizarMovimientos();
    const ia = idAlertaCompra(UID, "mov-a");
    const antes = escrituras();
    const r = await responderAlerta({ alertId: ia, respuesta: "fui_yo" });
    expect(r.ok).toBe(false);
    expect(escrituras()).toBe(antes);
    expect(h.fs.leer(COLLECTIONS.alerts, ia)).toMatchObject({ estado: "abierta", retencion: { activa: true } });
    expect(estadoMandato("a0")).toBe("suspendido");
  });

  it("con más de 100 mandatos vigentes crea igual la alerta con retención activa, sin suspensión parcial", async () => {
    sembrarMovimientos(UID);
    for (let i = 0; i < 101; i++) h.fs.sembrar(COLLECTIONS.mandates, `m${i}`, mandato(`m${i}`, UID));
    const r = await analizarMovimientos();
    expect(r).toMatchObject({ ok: true, mensaje: expect.stringMatching(/más de 100 mandatos vigentes.*no preparará pagos ni cobros/) });
    const [a] = alertasDe(UID);
    expect(a!.retencion).toMatchObject({ activa: true, mandatosSuspendidos: [] });
    expect(Object.values(h.fs.docs(COLLECTIONS.mandates)).every((m) => m.estado === "vigente")).toBe(true);
    // La retención bloquea igual: los flujos de pago consultan hayRetencionActiva*.
    expect(await hayRetencionActiva(UID)).toBe(true);
    const evs = eventos();
    expect(evs.map((e) => e.accion)).toEqual(["riesgo.alerta_crear"]);
    expect(evs[0]).toMatchObject({ resultado: "ok" });
    expect(evs[0]!.motivo).toMatch(/;mandatosSuspendidos=0;mandatos_sobre_tope=100$/);
  });

  it("al transferir poda de las otras alertas los mandatos que ya no están suspendidos", async () => {
    sembrarMovimientos(UID, [["mov-a", 4, 2_000_000]]);
    h.fs.sembrar(COLLECTIONS.mandates, "m1", mandato("m1", UID));
    await analizarMovimientos();
    h.fs.sembrar(COLLECTIONS.mandates, "m2", mandato("m2", UID));
    h.fs.sembrar(COLLECTIONS.bankMovements, "mov-b", movimiento("mov-b", UID, 2, -1_500_000, "COMPRA TARJETA OTRA TIENDA NUEVA", "electronica"));
    pasar30s();
    await analizarMovimientos();
    // El usuario revoca m1 por otro flujo mientras la alerta A sigue activa.
    h.fs.sembrar(COLLECTIONS.mandates, "m1", mandato("m1", UID, { estado: "revocado" }));
    const [ia, ib] = [idAlertaCompra(UID, "mov-a"), idAlertaCompra(UID, "mov-b")];
    await responderAlerta({ alertId: ib, respuesta: "fui_yo" });
    expect((h.fs.leer(COLLECTIONS.alerts, ia) as Alert).retencion.mandatosSuspendidos).toEqual(["m2"]);
    const ev = eventos().find((e) => e.accion === "riesgo.retencion_transferir")!;
    expect(ev.motivo).toBe(`desde=${ib};mandatos=1;podados=1`);
    await responderAlerta({ alertId: ia, respuesta: "fui_yo" });
    expect(estadoMandato("m1")).toBe("revocado");
    expect(estadoMandato("m2")).toBe("vigente");
  });

  it("audita los mandatos inválidos: se suspenden, y al cerrar quedan suspendidos con su código", async () => {
    sembrarMovimientos(UID);
    h.fs.sembrar(COLLECTIONS.mandates, "m-ok", mandato("m-ok", UID));
    h.fs.sembrar(COLLECTIONS.mandates, "m-malo", mandato("m-malo", UID, { maxTotal: -1 }));
    await analizarMovimientos();
    expect(estadoMandato("m-malo")).toBe("suspendido");
    const susp = eventos().filter((e) => e.accion === "mandato.suspender");
    expect(susp.find((e) => e.recurso.id === "m-malo")!.motivo).toMatch(/;mandato_invalido=1$/);
    expect(susp.find((e) => e.recurso.id === "m-ok")!.motivo).not.toMatch(/invalido/);

    await responderAlerta({ alertId: idAlertaCompra(UID, "mov-2m"), respuesta: "fui_yo" });
    expect(estadoMandato("m-ok")).toBe("vigente");
    expect(estadoMandato("m-malo")).toBe("suspendido");
    const queda = eventos().find((e) => e.accion === "mandato.queda_suspendido")!;
    expect(queda).toMatchObject({ resultado: "bloqueado", mandateId: "m-malo" });
    expect(queda.motivo).toMatch(/;mandato_invalido=1$/);
    const cabeza = h.fs.leer(COLLECTIONS.auditHeads, UID) as { hash: string };
    expect(verificarCadena(eventos(), { cabezaEsperada: cabeza.hash }).ok).toBe(true);
  });

  it("con exactamente 100 mandatos vigentes los suspende todos", async () => {
    sembrarMovimientos(UID);
    for (let i = 0; i < 100; i++) h.fs.sembrar(COLLECTIONS.mandates, `m${i}`, mandato(`m${i}`, UID));
    expect((await analizarMovimientos()).ok).toBe(true);
    const [a] = alertasDe(UID);
    expect(a!.retencion.mandatosSuspendidos).toHaveLength(100);
    expect(Object.values(h.fs.docs(COLLECTIONS.mandates)).every((m) => m.estado === "suspendido")).toBe(true);
  });

  it("límite de frecuencia: 1 análisis cada 30 s por usuario", async () => {
    sembrarMovimientos(UID);
    expect((await analizarMovimientos()).ok).toBe(true);
    const antes = escrituras();
    const r = await analizarMovimientos();
    expect(r).toMatchObject({ ok: false, mensaje: expect.stringMatching(/Espera un momento/) });
    expect(escrituras()).toBe(antes);
    expect(h.fs.leer(COLLECTIONS.rateLimits, UID)).toMatchObject({ analizarAlertas: { n: 1, ventanaInicio: T0 } });
    pasar30s();
    expect((await analizarMovimientos()).ok).toBe(true);
  });

  it("ignora movimientos más antiguos que la historia (13 × 30 + 30 días) y los ya conciliados", async () => {
    sembrarMovimientos(UID, []);
    h.fs.sembrar(COLLECTIONS.bankMovements, "mov-conc", { ...movimiento("mov-conc", UID, 3, -2_000_000, "PAGO PROVEEDOR NUEVO", "proveedores"), estado: "conciliado" });
    expect((await analizarMovimientos()).mensaje).toMatch(/no encontramos/);
    // Solo historia muy antigua: no alcanza el mínimo y no alerta.
    h.fs = crearFirestoreMemoria();
    for (let k = 0; k < 6; k++) h.fs.sembrar(COLLECTIONS.bankMovements, `viejo-${k}`, movimiento(`viejo-${k}`, UID, 430 + 30 * k, -70_000, "COMPRA TARJETA ZAPATERIA DEMO", "calzado"));
    h.fs.sembrar(COLLECTIONS.bankMovements, "mov-2m", movimiento("mov-2m", UID, 3, -2_000_000, "COMPRA TARJETA TIENDA NUEVA", "electronica"));
    expect((await analizarMovimientos()).mensaje).toMatch(/no encontramos/);
  });
});

describe("alerta de posible pago doble (T-44c)", () => {
  const ID = () => idAlertaPagoDoble(UID, "chg-1");
  const eventosDe = (owner: string) => (Object.values(h.fs.docs(COLLECTIONS.audit)) as AuditEvent[]).filter((e) => e.ownerUid === owner);

  it("listarAlertas la muestra con su tipo; marcarla revisada solo cambia la alerta y lo audita", async () => {
    await registrarAlertaPagoDoble({ ownerUid: UID, recursoId: "chg-1", monto: 18_000, origen: "payin" });
    const lista = await listarAlertas(UID);
    expect(lista).toEqual([expect.objectContaining({ id: ID(), tipo: "posible_pago_doble", estado: "abierta" })]);
    expect(etiquetaEstadoAlerta(lista[0]!)).toBe("Revisa el posible pago doble");

    // Las respuestas de compras no aplican a esta alerta.
    expect(await responderAlerta({ alertId: ID(), respuesta: "fui_yo" })).toEqual({ ok: false, mensaje: "No encontramos esa alerta." });

    const antes = Object.keys(h.fs.docs(COLLECTIONS.mandates)).length;
    const r = await revisarAlertaPagoDoble({ alertId: ID(), decision: "revisada" });
    expect(r).toMatchObject({ ok: true, mensaje: expect.stringMatching(/reembolso.*kuadrAI no lo hace por ti/) });
    const a = AlertSchema.parse(h.fs.leer(COLLECTIONS.alerts, ID()));
    expect(a).toMatchObject({ estado: "confirmada_por_usuario", resueltaEn: Date.now() });
    expect(etiquetaEstadoAlerta(a)).toBe("Revisada");
    expect(Object.keys(h.fs.docs(COLLECTIONS.mandates)).length).toBe(antes);
    // Solo se escriben la alerta y la auditoría: nada de plata.
    const lote = h.fs.commits.at(-1)!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set([COLLECTIONS.alerts, COLLECTIONS.audit, COLLECTIONS.auditHeads]));
    expect(eventosDe(UID).map((e) => [e.accion, e.motivo])).toEqual([["riesgo.alerta_pago_doble", "decision=revisada;reembolso=propuesto"]]);
    expect(h.refresh).toHaveBeenCalled();

    expect(await revisarAlertaPagoDoble({ alertId: ID(), decision: "descartada" })).toEqual({ ok: false, mensaje: "Ya revisaste esta alerta." });
  });

  it("descartarla; ajena, inexistente, de compras o con campos extra → no encontrada sin escribir", async () => {
    await registrarAlertaPagoDoble({ ownerUid: UID, recursoId: "chg-1", monto: 18_000, origen: "payout" });
    h.sesion = { uid: OTRO, roles: ["pyme"] };
    expect(await revisarAlertaPagoDoble({ alertId: ID(), decision: "revisada" })).toEqual({ ok: false, mensaje: "No encontramos esa alerta." });
    h.sesion = { uid: UID, roles: ["freelancer"] };
    expect(await revisarAlertaPagoDoble({ alertId: idAlertaPagoDoble(UID, "otro"), decision: "revisada" })).toMatchObject({ ok: false });
    expect(await revisarAlertaPagoDoble({ alertId: idAlertaCompra(UID, "mov-1"), decision: "revisada" })).toMatchObject({ ok: false });
    expect(await revisarAlertaPagoDoble({ alertId: ID(), decision: "reembolsar" })).toMatchObject({ ok: false });
    expect(await revisarAlertaPagoDoble({ alertId: ID(), decision: "revisada", estado: "descartada" })).toMatchObject({ ok: false });
    expect(h.fs.leer(COLLECTIONS.alerts, ID())!.estado).toBe("abierta");

    expect(await revisarAlertaPagoDoble({ alertId: ID(), decision: "descartada" })).toEqual({ ok: true, mensaje: "Listo, descartamos la alerta." });
    expect(h.fs.leer(COLLECTIONS.alerts, ID())!.estado).toBe("descartada");
  });
});
