/**
 * Tests de servidor de "Entender mi plata" (T-47): gastos, cartola, deudas y
 * corregir categoría. Firestore en memoria con auditoría REAL (hash
 * encadenado) y el mock REAL de finanzas abiertas; solo se reemplazan sesión,
 * Admin SDK y `next/cache`.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { CARTOLA_DEMO } from "@kuadrai/integrations/open-finance";
import type { AuditEvent, Consent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-camila", roles: ["pyme"] } as { uid: string; roles: string[] } | null,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fentender" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/lib/crypto/sealer", () => ({ pepperBlindIndex: () => "pepper-de-test-entender-0123456789abcdef" }));

const { obtenerGastos, obtenerCartola, obtenerDeudas, guardarCategoria, claveRegla, AccesoDenegado, LIMITE_LECTURA } = await import("./servidor");
const { verMisGastos, verMiCartola, corregirCategoria } = await import("./acciones");
const { obtenerMisDeudas } = await import("./consultas");
const { FINALIDADES, INSTITUCION_MOCK } = await import("@/lib/data/finanzas-abiertas/catalogo");
const { claveGlosa } = await import("@kuadrai/agents");

const YO = "u-camila";
const OTRA = "u-otra";
// 15:00 UTC = 12:00 en Santiago (UTC-3 en verano): "hoy" es 2026-12-06.
const AHORA = new Date("2026-12-06T15:00:00Z");
const T0 = AHORA.getTime() - 10 * 86_400_000;
const idOf = (n: number) => `of-00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function consent(id: string, sobre: Partial<Consent> = {}): Consent {
  return {
    id,
    ownerUid: YO,
    creadoEn: T0,
    actualizadoEn: T0,
    tipo: "open_finance",
    institucion: INSTITUCION_MOCK,
    finalidad: FINALIDADES.explicar,
    datos: ["saldos", "transacciones"],
    vigenteHasta: "2027-03-06",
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
/** Suma de los cargos de la demo de un mes relativo y categoría según una glosa. */
const sumaDemo = (mes: -1 | -2, filtro: (g: string) => boolean) =>
  CARTOLA_DEMO.filter((m) => m.mes === mes && m.monto < 0 && filtro(m.glosa)).reduce((s, m) => s - m.monto, 0);

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AHORA);
});
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.setSystemTime(AHORA);
  h.fs = crearFirestoreMemoria();
  h.sesion = { uid: YO, roles: ["pyme"] };
});

describe("gastos", () => {
  it("por defecto resume el último mes completo contra el anterior, con montos enteros que cuadran", async () => {
    sembrar(consent(idOf(1)));
    const r = await obtenerGastos();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r).toMatchObject({ mes: "2026-11", mesAnterior: "2026-10", mesEnCurso: false, mesesDisponibles: ["2026-12", "2026-11", "2026-10"], sinMesAnterior: false });
    const sinTraspasos = (g: string) => !g.startsWith("Traspaso");
    expect(r.totalGastos).toBe(sumaDemo(-1, sinTraspasos));
    expect(r.totalGastosMesAnterior).toBe(sumaDemo(-2, sinTraspasos));
    expect(r.categorias.reduce((s, c) => s + c.total, 0)).toBe(r.totalGastos);
    expect(r.categorias.find((c) => c.categoria === "insumos")).toMatchObject({ total: sumaDemo(-1, (g) => /arcilla|embalaje|insumos/i.test(g)) });
    // Lo que más creció: la transferencia alta a un destino nuevo.
    expect(r.masCrecio).toMatchObject({ categoria: "transferencias_personas", diferencia: 405_000 });
    expect(r.frase).toContain("En noviembre gastaste");
    expect(r.avisos.join(" ")).toContain("no es asesoría");
    expect(r.avisos.join(" ")).toContain("contador");
    expect(r.fuente).toMatchObject({ institucion: INSTITUCION_MOCK, vigenteHasta: "2027-03-06", consumido: false, demo: true });
    // Movimientos del mes, del más nuevo al más antiguo, con la glosa marcada y "otros".
    expect(r.movimientos.every((m) => m.fecha.startsWith("2026-11"))).toBe(true);
    expect(r.movimientos[0]!.fecha >= r.movimientos[r.movimientos.length - 1]!.fecha).toBe(true);
    expect(r.movimientos.some((m) => m.glosaSospechosa)).toBe(true);
    expect(r.movimientos.filter((m) => m.esOtros).every((m) => m.confianza === "baja")).toBe(true);
    expect(r.movimientos.every((m) => /^[0-9a-f]{64}$/.test(m.claveRegla))).toBe(true);
  });

  it("mes en curso y mes sin anterior (variación sin dividir por cero)", async () => {
    sembrar(consent(idOf(1)));
    const actual = await obtenerGastos({ mes: "2026-12" });
    expect(actual).toMatchObject({ ok: true, mesEnCurso: true });
    const primero = await obtenerGastos({ mes: "2026-10" });
    expect(primero.ok).toBe(true);
    if (!primero.ok) return;
    expect(primero.sinMesAnterior).toBe(true);
    expect(primero.masCrecio).toBeNull();
    expect(primero.categorias.every((c) => c.variacionPct === null)).toBe(true);
  });

  it("mes inválido o fuera de los disponibles: entrada_invalida, sin leer ni auditar", async () => {
    sembrar(consent(idOf(1)));
    for (const mes of ["2026-13", "2025-01", "nov", "2027-01", 202611]) {
      await expect(obtenerGastos({ mes })).resolves.toMatchObject({ ok: false, codigo: "entrada_invalida" });
    }
    expect(eventos()).toHaveLength(0);
  });

  it("la Server Action delega con la sesión", async () => {
    sembrar(consent(idOf(1)));
    await expect(verMisGastos()).resolves.toMatchObject({ ok: true, mes: "2026-11" });
    await expect(verMisGastos({ mes: "2026-10" })).resolves.toMatchObject({ ok: true, mes: "2026-10" });
  });
});

describe("consentimiento", () => {
  const sinConsentimiento = (motivo: string) => ({ ok: false, codigo: "sin_consentimiento", motivo, enlace: "/finanzas-abiertas" });

  it("sin consentimiento: sin_consentimiento con el enlace, en gastos y en cartola, sin auditoría de uso", async () => {
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("inexistente"));
    await expect(obtenerCartola()).resolves.toMatchObject(sinConsentimiento("inexistente"));
    await expect(verMiCartola()).resolves.toMatchObject(sinConsentimiento("inexistente"));
    expect(eventos()).toHaveLength(0);
  });

  it("vence justo en el borde: vale el último día hasta las 23:59 de Santiago y no al día siguiente", async () => {
    sembrar(consent(idOf(1), { vigenteHasta: "2026-12-06" }));
    await expect(obtenerGastos()).resolves.toMatchObject({ ok: true });
    // 02:30 UTC del 7 = 23:30 del 6 en Santiago: todavía vigente.
    vi.setSystemTime(new Date("2026-12-07T02:30:00Z"));
    await expect(obtenerGastos()).resolves.toMatchObject({ ok: true });
    // 03:30 UTC del 7 = 00:30 del 7 en Santiago: expirado.
    vi.setSystemTime(new Date("2026-12-07T03:30:00Z"));
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("expirado"));
  });

  it("revocado, sin 'transacciones' o con otra finalidad: cada uno con su motivo", async () => {
    sembrar(consent(idOf(1), { estado: "revocado", revocadoEn: T0 }));
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("revocado"));
    sembrar(consent(idOf(2), { datos: ["saldos"] }));
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("alcance"));
    sembrar(consent(idOf(3), { finalidad: FINALIDADES.conciliar }));
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("finalidad"));
    expect(eventos()).toHaveLength(0);
  });

  it("pendiente o de otro tipo no sirven", async () => {
    sembrar(consent(idOf(1), { estado: "pendiente", otorgadoEn: undefined }));
    sembrar(consent(idOf(2), { tipo: "cartola_subida" }));
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("inexistente"));
  });

  it("el consentimiento de otra persona no da acceso, ni elegido solo ni pedido por id", async () => {
    sembrar(consent(idOf(9), { ownerUid: OTRA }));
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("inexistente"));
    await expect(obtenerGastos({ consentId: idOf(9) })).resolves.toMatchObject(sinConsentimiento("inexistente"));
    await expect(obtenerCartola({ consentId: "../consents/x" })).resolves.toMatchObject(sinConsentimiento("inexistente"));
    expect(eventos()).toHaveLength(0);
  });

  it("un solo uso: nunca se elige solo; pedido por id se consume y no sirve una segunda vez", async () => {
    sembrar(consent(idOf(1), { vigenteHasta: "2026-12-06", otorgadoEn: AHORA.getTime() - 3_600_000 }));
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("inexistente"));
    const r = await obtenerGastos({ consentId: idOf(1) });
    expect(r).toMatchObject({ ok: true, fuente: { consumido: true } });
    expect(h.fs.leer("consents", idOf(1))).toMatchObject({ estado: "expirado" });
    await expect(obtenerGastos({ consentId: idOf(1) })).resolves.toMatchObject(sinConsentimiento("expirado"));
  });

  it("revocado entre la autorización y la lectura: se corta igual", async () => {
    sembrar(consent(idOf(1)));
    const original = h.fs.db.runTransaction.bind(h.fs.db);
    let n = 0;
    h.fs.db.runTransaction = (async (fn: Parameters<typeof original>[0]) => {
      const r = await original(fn);
      // Tras la transacción de autorización (la 2.ª: la 1.ª es el límite), alguien revoca.
      if (++n === 2) h.fs.sembrar("consents", idOf(1), consent(idOf(1), { estado: "revocado" }));
      return r;
    }) as typeof h.fs.db.runTransaction;
    await expect(obtenerGastos()).resolves.toMatchObject(sinConsentimiento("revocado"));
  });

  it("elige el permiso con plazo más vigente entre varios", async () => {
    sembrar(consent(idOf(1), { vigenteHasta: "2026-12-20" }));
    sembrar(consent(idOf(2), { vigenteHasta: "2027-06-01", creadoEn: T0 - 1000 }));
    const r = await obtenerGastos();
    expect(r).toMatchObject({ ok: true, fuente: { vigenteHasta: "2027-06-01" } });
  });
});

describe("auditoría", () => {
  it("cada lectura es un consentimiento.usar con solo códigos; nada sensible en la auditoría", async () => {
    sembrar(consent(idOf(1)));
    await obtenerGastos();
    await obtenerCartola();
    const usos = eventos().filter((e) => e.accion === "consentimiento.usar");
    expect(usos.map((e) => e.motivo)).toEqual([
      "alcances=saldos,transacciones;vigencia=plazo;uso=entender_gastos",
      "alcances=saldos,transacciones;vigencia=plazo;uso=entender_cartola",
    ]);
    expect(usos[0]).toMatchObject({ ownerUid: YO, actor: { tipo: "usuario", id: YO }, recurso: { coleccion: "consents", id: idOf(1) }, resultado: "ok" });
    const crudo = JSON.stringify(eventos()).toLowerCase();
    for (const m of CARTOLA_DEMO) {
      expect(crudo).not.toContain(m.glosa.toLowerCase().slice(0, 12));
      expect(crudo).not.toContain(String(Math.abs(m.monto)));
    }
    expect(crudo).not.toMatch(/fuentes|soto|arriendo|ignora/);
    expect(cadenaValida()).toBe(true);
  });
});

describe("cartola", () => {
  it("mes pasado: saldos, top 3, cargos que se repiten, movimiento raro y glosa marcada", async () => {
    sembrar(consent(idOf(1)));
    const r = await obtenerCartola();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r).toMatchObject({ mes: "2026-11", desde: "2026-11-01", hasta: "2026-11-30" });
    const nov = CARTOLA_DEMO.filter((m) => m.mes === -1);
    expect(r.cantidad).toBe(nov.length);
    expect(r.totalEntradas).toBe(nov.filter((m) => m.monto > 0).reduce((s, m) => s + m.monto, 0));
    expect(r.totalSalidas).toBe(nov.filter((m) => m.monto < 0).reduce((s, m) => s - m.monto, 0));
    // Saldo al cierre = saldo de hoy (mock) − lo movido en diciembre hasta hoy.
    const diciembre = CARTOLA_DEMO.filter((m) => m.mes === 0 && m.dia <= 6).reduce((s, m) => s + m.monto, 0);
    expect(r.saldoFinal).toBe(1_284_350 + 96_400 - diciembre);
    expect(r.saldoInicial).toBe(r.saldoFinal! - r.neto);
    expect(r.grandes.map((g) => g.monto)).toEqual([508_500, -420_000, -250_000]);
    const susc = r.recurrentes.find((x) => x.tipo === "suscripcion");
    expect(susc).toMatchObject({ montosVarian: true, montoMinimo: 9_990, montoMaximo: 10_290 });
    expect(r.recurrentes.some((x) => x.tipo === "comision")).toBe(true);
    expect(r.raros).toContainEqual(expect.objectContaining({ motivo: "destinatario_nuevo_alto", monto: -420_000 }));
    expect(r.glosasMarcadas).toHaveLength(1);
    expect(r.fichas.map((f) => f.tipo)).toEqual(expect.arrayContaining(["saldo", "grandes", "recurrente", "raro", "glosa_marcada"]));
    expect(r.aviso).toContain("no acusaciones");
    expect(JSON.stringify(r)).not.toMatch(/<|>/);
  });

  it("sin alcance de saldos: saldos en null", async () => {
    sembrar(consent(idOf(1), { datos: ["transacciones"] }));
    const r = await obtenerCartola();
    expect(r).toMatchObject({ ok: true, saldoInicial: null, saldoFinal: null });
    expect(eventos()[0]!.motivo).toBe("alcances=transacciones;vigencia=plazo;uso=entender_cartola");
  });

  it("mes en curso: el período termina hoy", async () => {
    sembrar(consent(idOf(1)));
    await expect(obtenerCartola({ mes: "2026-12" })).resolves.toMatchObject({ ok: true, desde: "2026-12-01", hasta: "2026-12-06" });
  });
});

describe("sesión y DAL", () => {
  it("sin sesión: redirige antes de leer nada", async () => {
    h.sesion = null;
    await expect(obtenerGastos()).rejects.toThrow("NEXT_REDIRECT");
    await expect(obtenerCartola()).rejects.toThrow("NEXT_REDIRECT");
    await expect(obtenerDeudas()).rejects.toThrow("NEXT_REDIRECT");
    await expect(corregirCategoria({})).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.transacciones).toBe(0);
  });

  it("un uid que no es el de la sesión se rechaza", async () => {
    await expect(obtenerGastos({ uid: OTRA })).rejects.toBeInstanceOf(AccesoDenegado);
    await expect(obtenerMisDeudas(OTRA)).rejects.toBeInstanceOf(AccesoDenegado);
  });

  it("límite de lecturas por hora", async () => {
    sembrar(consent(idOf(1), { datos: ["transacciones"] }));
    for (let i = 0; i < LIMITE_LECTURA.max; i++) await obtenerGastos();
    await expect(obtenerGastos()).resolves.toMatchObject({ ok: false, codigo: "limite" });
    // El intento sobre el límite no lee ni audita.
    expect(eventos()).toHaveLength(LIMITE_LECTURA.max);
  });
});

describe("corregir categoría", () => {
  it("crea una regla propia que se aplica en la próxima lectura; sin glosa guardada y auditoría con solo el código", async () => {
    sembrar(consent(idOf(1)));
    const antes = await obtenerGastos();
    if (!antes.ok) throw new Error("se esperaba ok");
    const super_ = antes.movimientos.find((m) => m.glosa === "Compra supermercado")!;
    expect(super_).toMatchObject({ categoria: "otros", esOtros: true });

    await expect(corregirCategoria({ claveRegla: super_.claveRegla, categoria: "insumos" })).resolves.toMatchObject({ ok: true });
    const despues = await obtenerGastos();
    if (!despues.ok) throw new Error("se esperaba ok");
    for (const m of despues.movimientos.filter((x) => x.glosa === "Compra supermercado")) expect(m).toMatchObject({ categoria: "insumos", regla: "propia" });
    expect(despues.otros.cantidad).toBe(0);

    const reglas = Object.values(h.fs.docs("expenseRules"));
    expect(reglas).toHaveLength(1);
    expect(reglas[0]).toMatchObject({ ownerUid: YO, claveRegla: super_.claveRegla, categoria: "insumos" });
    expect(JSON.stringify(reglas).toLowerCase()).not.toContain("supermercado");
    expect(super_.claveRegla).toBe(claveRegla(YO, claveGlosa("Compra supermercado")));
    // Con pepper (HMAC), no el sha256 adivinable de antes: sin el pepper no se puede probar glosas comunes.
    const sinPepper = createHash("sha256").update(`expense-rule:v1:${claveGlosa("Compra supermercado")}`).digest("hex");
    expect(super_.claveRegla).not.toBe(sinPepper);
    // Y depende del usuario: la misma glosa no correlaciona cuentas.
    expect(claveRegla(OTRA, claveGlosa("Compra supermercado"))).not.toBe(super_.claveRegla);

    const ev = eventos().find((e) => e.accion === "entender.regla_categoria")!;
    expect(ev.motivo).toBe("categoria=insumos;crear");
    expect(JSON.stringify(ev).toLowerCase()).not.toContain("supermercado");
    expect(cadenaValida()).toBe(true);

    // Repetir la misma categoría no escribe otra vez.
    const n = eventos().length;
    await expect(guardarCategoria({ claveRegla: super_.claveRegla, categoria: "insumos" })).resolves.toMatchObject({ ok: true, mensaje: "Esa categoría ya estaba guardada." });
    expect(eventos()).toHaveLength(n);
  });

  it("entrada inválida: clave no hex, categoría desconocida o claves extra", async () => {
    const clave = "a".repeat(64);
    for (const e of [{ claveRegla: "x", categoria: "insumos" }, { claveRegla: clave, categoria: "criptomonedas" }, { claveRegla: clave, categoria: "insumos", ownerUid: OTRA }, null, "insumos"]) {
      await expect(corregirCategoria(e)).resolves.toMatchObject({ ok: false, codigo: "entrada_invalida" });
    }
    expect(Object.keys(h.fs.docs("expenseRules"))).toHaveLength(0);
  });

  it("las reglas de otra persona no se aplican", async () => {
    sembrar(consent(idOf(1)));
    const clave = claveRegla(YO, claveGlosa("Compra supermercado"));
    h.fs.sembrar("expenseRules", `${OTRA}_${clave}`, { id: `${OTRA}_${clave}`, ownerUid: OTRA, creadoEn: T0, actualizadoEn: T0, claveRegla: clave, categoria: "insumos" });
    // Un documento con mi uid en el campo pero bajo el id de otra persona tampoco.
    h.fs.sembrar("expenseRules", `${OTRA}_x`, { id: `${OTRA}_x`, ownerUid: YO, creadoEn: T0, actualizadoEn: T0, claveRegla: clave, categoria: "insumos" });
    const r = await obtenerGastos();
    if (!r.ok) throw new Error("se esperaba ok");
    expect(r.movimientos.find((m) => m.glosa === "Compra supermercado")!.categoria).toBe("otros");
  });
});

describe("deudas", () => {
  const base = (id: string, ownerUid = YO) => ({ id, ownerUid, creadoEn: T0, actualizadoEn: T0 });

  it("separa me deben / debo, ordena por vencimiento y muestra la fuente; lo de otra persona no aparece", async () => {
    h.fs.sembrar("ledgers", "l-josefa", { ...base("l-josefa"), clienteId: "c1", clienteNombre: "Josefa R.", saldo: 20_000, movimientos: [] });
    h.fs.sembrar("ledgers", "l-ana", { ...base("l-ana"), clienteId: "c2", clienteNombre: "Ana P.", saldo: -3_000, movimientos: [] });
    h.fs.sembrar("ledgers", "l-ajena", { ...base("l-ajena", OTRA), clienteId: "c3", clienteNombre: "Ajena", saldo: 99_000, movimientos: [] });
    const cobro = (id: string, ownerUid: string, monto: number, estado: string, origen: { tipo: string; id: string }) => ({
      ...base(id, ownerUid), referencia: `KDR-${id}`, provider: "mock", monto, asunto: `Asunto ${id}`, estado, origen,
    });
    h.fs.sembrar("charges", "c-taller", cobro("c-taller", YO, 18_000, "pendiente", { tipo: "venta_chat", id: "v1" }));
    h.fs.sembrar("charges", "c-fiado", cobro("c-fiado", YO, 5_000, "pagado", { tipo: "fiado", id: "l-josefa" }));
    h.fs.sembrar("charges", "c-borrador", cobro("c-borrador", YO, 32_000, "borrador", { tipo: "manual", id: "m1" }));
    h.fs.sembrar("charges", "c-ajeno", cobro("c-ajeno", OTRA, 77_000, "pendiente", { tipo: "manual", id: "m2" }));
    const obl = (id: string, ownerUid: string, vencimiento: string, estado: string, monto = 41_200) => ({
      ...base(id, ownerUid), tipo: "F29", descripcion: "IVA", periodo: "2026-11", vencimiento, monto, estado, fuente: "sii",
    });
    h.fs.sembrar("obligations", "o-f29", obl("o-f29", YO, "2026-12-20", "pendiente"));
    h.fs.sembrar("obligations", "o-vieja", obl("o-vieja", YO, "2026-11-20", "vencida", 10_000));
    h.fs.sembrar("obligations", "o-pagada", obl("o-pagada", YO, "2026-10-20", "pagada"));
    h.fs.sembrar("obligations", "o-ajena", obl("o-ajena", OTRA, "2026-12-01", "pendiente"));
    h.fs.sembrar("taxDocuments", "d-arcilla", {
      ...base("d-arcilla"), tipo: { clase: "dte", codigo: 33 }, direccion: "recibido", folio: "881", fechaEmision: "2026-11-25", contraparteNombre: "Arcillas del Sur",
      neto: 50_000, iva: 9_500, exento: 0, total: 59_500, moneda: "CLP", estadoPago: "pendiente", origen: "mock",
    });

    const r = await obtenerDeudas();
    expect(r.meDeben.items.map((i) => [i.tipo, i.monto, i.fuente.tipo])).toEqual([
      // Sin fecha los dos: primero el monto mayor.
      ["cobro_pendiente", 18_000, "cobros"],
      ["fiado", 15_000, "fiado"], // 20.000 menos el abono por link de 5.000
    ]);
    expect(r.meDeben.total).toBe(33_000);
    expect(r.debo.items.map((i) => i.id)).toEqual(["obligacion:o-vieja", "obligacion:o-f29", "documento:d-arcilla", "fiado:l-ana"]);
    expect(r.debo.items[0]).toMatchObject({ estado: "vencida", fuente: { ruta: "/copiloto" } });
    expect(r.debo.items[2]).toMatchObject({ vencimiento: "2026-12-25", vencimientoEstimado: true, demo: true, fuente: { tipo: "documentos" } });
    expect(r.debo.items[3]).toMatchObject({ tipo: "fiado_a_favor", monto: 3_000, vencimiento: null });
    expect(r.debo.total).toBe(10_000 + 41_200 + 59_500 + 3_000);
    expect(JSON.stringify(r)).not.toMatch(/Ajena|c-ajeno|o-ajena|99000|77000/);
  });

  it("sin datos: grupos vacíos y totales en 0", async () => {
    const r = await obtenerDeudas();
    expect(r).toMatchObject({ ok: true, hoy: "2026-12-06", meDeben: { items: [], total: 0, sinMonto: 0 }, debo: { items: [], total: 0, sinMonto: 0 }, truncado: false });
  });

  it("quien boletea: suma la Operación Renta del copiloto, sin monto (por confirmar con el contador)", async () => {
    h.sesion = { uid: YO, roles: ["freelancer"] };
    const r = await obtenerDeudas();
    const renta = r.debo.items.find((i) => i.tipo === "renta")!;
    expect(renta).toMatchObject({ monto: null, vencimiento: "2027-04-30", fuente: { tipo: "copiloto" } });
    expect(renta.detalle).toContain("contador");
    expect(r.debo.sinMonto).toBe(1);
  });

  it("no necesita consentimiento ni audita", async () => {
    await obtenerDeudas();
    expect(eventos()).toHaveLength(0);
  });
});

describe("contrato para el cliente", () => {
  it("las etiquetas y listas de categorías del cliente calzan con el agente y con el esquema", async () => {
    const tipos = await import("./tipos");
    const agentes = await import("@kuadrai/agents");
    const { CategoriaMovimientoSchema } = await import("@kuadrai/shared");
    expect(tipos.ETIQUETAS_CATEGORIA).toEqual(agentes.ETIQUETAS_CATEGORIA);
    expect(new Set([...tipos.CATEGORIAS_PARA_CARGO, ...tipos.CATEGORIAS_PARA_ABONO])).toEqual(new Set(CategoriaMovimientoSchema.options));
    for (const c of tipos.CATEGORIAS_PARA_CARGO) expect(agentes.categoriaCompatible(c, -1)).toBe(true);
    for (const c of tipos.CATEGORIAS_PARA_ABONO) expect(agentes.categoriaCompatible(c, 1)).toBe(true);
  });
});
