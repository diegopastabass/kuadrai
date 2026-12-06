/**
 * Server Actions de fiado con Firestore en memoria y auditoría REAL (cadena
 * verificada). Se reemplazan la sesión, el Admin SDK, `next/cache` y
 * `crearCobroInterno` (nunca se llama a Payku en estos tests).
 */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import { LedgerSchema, type AuditEvent, type Ledger } from "@kuadrai/shared";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-cami", roles: ["freelancer"] } as { uid: string; roles: string[] } | null,
  refresh: vi.fn(),
  crear: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Ffiado" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));
vi.mock("../cobros/crear", () => ({ crearCobroInterno: h.crear }));

const { anotarFiado, cobrarFiadoConLink, crearClienteFiado, registrarAbono } = await import("./acciones");
const { listarLibretas } = await import("./repositorio");

const T0 = Date.parse("2026-12-05T15:00:00Z");

/** Agrega un `idempotencyKey` nuevo salvo que el test fije uno. */
function formulario(campos: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries({ idempotencyKey: randomUUID(), ...campos })) f.append(k, v);
  return f;
}

function libreta(id: string, ownerUid: string, extra: Partial<Ledger> = {}): Datos {
  return LedgerSchema.parse({
    id, ownerUid, creadoEn: T0 - 1000, actualizadoEn: T0 - 1000, clienteId: `cli-${id}`, clienteNombre: "Ana P.", saldo: 20_000, tope: 30_000,
    movimientos: [{ id: "m1", tipo: "cargo", monto: 20_000, detalle: "Tortas", creadoEn: T0 - 1000 }], ...extra,
  }) as Datos;
}

function cobro(id: string, ownerUid: string, ledgerId: string, monto: number, estado: string): Datos {
  return {
    id, ownerUid, creadoEn: T0 - 500, actualizadoEn: T0 - 500, referencia: `KUA-${id.toUpperCase().padEnd(6, "X").slice(0, 6)}`,
    provider: "mock", providerId: `p-${id}`, url: `https://des.payku.cl/${id}`, monto, asunto: "Abono", estado, origen: { tipo: "fiado", id: ledgerId },
  };
}

const auditoria = () => (Object.values(h.fs.docs("audit")) as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));
const cadenaValida = (uid: string) => {
  const cabeza = h.fs.leer("auditHeads", uid) as { hash: string };
  return verificarCadena(auditoria().filter((e) => e.ownerUid === uid), { cabezaEsperada: cabeza.hash }).ok;
};
const leerLibreta = (id: string) => LedgerSchema.parse(h.fs.leer("ledgers", id));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  h.sesion = { uid: "u-cami", roles: ["freelancer"] };
  h.refresh.mockReset();
  h.crear.mockReset();
  h.crear.mockResolvedValue({ ok: true, cobro: { id: "chg-nuevo", referencia: "KUA-ABCDEF", url: "https://des.payku.cl/nuevo" } });
  h.fs = crearFirestoreMemoria({
    ledgers: { "l-ana": libreta("l-ana", "u-cami"), "l-ajena": libreta("l-ajena", "u-otro") },
    charges: { "c-pagado": cobro("c-pagado", "u-cami", "l-ana", 5_000, "pagado") },
  });
});

describe("sesión", () => {
  it("sin sesión ninguna acción escribe ni crea cobros", async () => {
    h.sesion = null;
    await expect(crearClienteFiado(null, formulario({ nombre: "Ana", tope: "" }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "" }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "" }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "1000", emailPagador: "a@b.cl" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
    expect(h.crear).not.toHaveBeenCalled();
  });
});

describe("crearClienteFiado", () => {
  it("crea la libreta con tope y audita fiado.cliente sin PII", async () => {
    const r = await crearClienteFiado(null, formulario({ nombre: "  Don   Pepe ", tope: "$50.000" }));
    expect(r.ok).toBe(true);
    const nuevas = Object.values(h.fs.docs("ledgers")).filter((l) => l.clienteNombre === "Don Pepe");
    expect(nuevas).toHaveLength(1);
    expect(nuevas[0]).toMatchObject({ ownerUid: "u-cami", saldo: 0, tope: 50_000, movimientos: [] });
    const ev = auditoria().at(-1)!;
    expect(ev).toMatchObject({ accion: "fiado.cliente", resultado: "ok", motivo: "cliente_nuevo_con_tope", recurso: { coleccion: "ledgers", id: nuevas[0]!.id } });
    expect(JSON.stringify(ev)).not.toContain("Pepe");
    expect(cadenaValida("u-cami")).toBe(true);
    expect(h.refresh).toHaveBeenCalled();
  });

  it("tope opcional", async () => {
    await crearClienteFiado(null, formulario({ nombre: "Rosa", tope: "" }));
    const rosa = Object.values(h.fs.docs("ledgers")).find((l) => l.clienteNombre === "Rosa")!;
    expect(rosa.tope).toBeUndefined();
    expect(auditoria().at(-1)!.motivo).toBe("cliente_nuevo");
  });

  it("rechaza nombres con links o tope inválido", async () => {
    const r1 = await crearClienteFiado(null, formulario({ nombre: "Ana www.evil.cl", tope: "" }));
    expect(r1.ok).toBe(false);
    expect(r1.errores?.nombre).toBeDefined();
    const r2 = await crearClienteFiado(null, formulario({ nombre: "Ana", tope: "12,5" }));
    expect(r2.errores?.tope).toBeDefined();
    expect(h.fs.commits).toHaveLength(0);
  });
});

describe("anotarFiado", () => {
  it("anota el cargo en transacción y audita fiado.cargo", async () => {
    const r = await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "$8.500", detalle: "Dos kuchen" }));
    expect(r.ok).toBe(true);
    const l = leerLibreta("l-ana");
    expect(l.saldo).toBe(28_500);
    expect(l.movimientos.at(-1)).toMatchObject({ tipo: "cargo", monto: 8_500, detalle: "Dos kuchen" });
    expect(h.fs.escriturasEn("ledgers").every((w) => w.enTransaccion)).toBe(true);
    expect(auditoria().at(-1)).toMatchObject({ accion: "fiado.cargo", resultado: "ok", motivo: "cargo_anotado" });
    expect(cadenaValida("u-cami")).toBe(true);
  });

  it("el tope cuenta el saldo vigente: descuenta los cobros por link pagados", async () => {
    // Libreta 20.000 − pagado 5.000 = 15.000; tope 30.000 → caben 15.000 justos.
    const ok = await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "15.000", detalle: "" }));
    expect(ok.ok).toBe(true);
    expect(leerLibreta("l-ana").saldo).toBe(35_000);
  });

  it("un cargo sobre el tope se rechaza con mensaje claro, sin tocar la libreta, y queda auditado", async () => {
    const antes = leerLibreta("l-ana");
    const r = await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "15.001", detalle: "" }));
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/tope es \$30\.000/);
    expect(r.mensaje).toMatch(/hasta \$15\.000/);
    expect(leerLibreta("l-ana")).toEqual(antes);
    expect(auditoria().at(-1)).toMatchObject({ accion: "fiado.cargo", resultado: "rechazado", motivo: "supera_tope" });
    expect(cadenaValida("u-cami")).toBe(true);
  });

  it("la libreta de otro usuario no existe para mí", async () => {
    const antes = leerLibreta("l-ajena");
    const r = await anotarFiado(null, formulario({ ledgerId: "l-ajena", monto: "1000", detalle: "" }));
    expect(r).toMatchObject({ ok: false, mensaje: "No encontramos a ese cliente en tu libreta." });
    expect(leerLibreta("l-ajena")).toEqual(antes);
    expect(h.fs.docs("audit")).toEqual({});
  });

  it("valida el monto y el id", async () => {
    expect((await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "-5", detalle: "" }))).errores?.monto).toBeDefined();
    expect((await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "6.000.000", detalle: "" }))).errores?.monto).toBeDefined();
    expect((await anotarFiado(null, formulario({ ledgerId: "../x", monto: "1000", detalle: "" }))).errores?.ledgerId).toBeDefined();
    expect((await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "ver https://x.cl" }))).errores?.detalle).toBeDefined();
    expect(h.fs.commits).toHaveLength(0);
  });
});

describe("registrarAbono", () => {
  it("registra el abono en efectivo y audita fiado.abono", async () => {
    const r = await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "5000", detalle: "" }));
    expect(r.ok).toBe(true);
    const l = leerLibreta("l-ana");
    expect(l.saldo).toBe(15_000);
    expect(l.movimientos.at(-1)).toMatchObject({ tipo: "abono", monto: 5_000, detalle: "Abono en efectivo" });
    expect(auditoria().at(-1)).toMatchObject({ accion: "fiado.abono", resultado: "ok", motivo: "abono_efectivo" });
    expect(cadenaValida("u-cami")).toBe(true);
  });

  it("no acepta abonar más de lo que debe (contando lo pagado por link)", async () => {
    const r = await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "15.001", detalle: "" }));
    expect(r.ok).toBe(false);
    expect(r.mensaje).toContain("$15.000");
    expect(leerLibreta("l-ana").saldo).toBe(20_000);
    expect(auditoria().at(-1)).toMatchObject({ accion: "fiado.abono", resultado: "rechazado", motivo: "abono_mayor_que_saldo" });
  });

  it("no toca libretas ajenas", async () => {
    const r = await registrarAbono(null, formulario({ ledgerId: "l-ajena", monto: "1000", detalle: "" }));
    expect(r.ok).toBe(false);
    expect(leerLibreta("l-ajena").saldo).toBe(20_000);
  });
});

describe("cobrarFiadoConLink", () => {
  it("crea el cobro con origen fiado y el id de la libreta, sin escribir la libreta", async () => {
    const r = await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "$15.000", emailPagador: " ANA@FICTICIO.CL " }));
    expect(r).toMatchObject({ ok: true, cobro: { id: "chg-nuevo", url: "https://des.payku.cl/nuevo" } });
    expect(h.crear).toHaveBeenCalledTimes(1);
    expect(h.crear).toHaveBeenCalledWith("u-cami", {
      monto: 15_000,
      asunto: "Abono a tu libreta de fiado",
      emailPagador: "ana@ficticio.cl",
      origen: { tipo: "fiado", id: "l-ana" },
      pagadorNombre: "Ana P.",
    });
    expect(h.crear.mock.calls[0]![1].asunto).not.toContain("Ana");
    expect(h.fs.escriturasEn("ledgers")).toHaveLength(0);
  });

  it("no cobra más que el saldo vigente", async () => {
    const r = await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "15.001", emailPagador: "a@b.cl" }));
    expect(r.ok).toBe(false);
    expect(r.mensaje).toContain("$15.000");
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("descuenta los links abiertos para que no paguen de más", async () => {
    h.fs.sembrar("charges", "c-abierto", cobro("c-abierto", "u-cami", "l-ana", 10_000, "enviado"));
    const r = await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "6.000", emailPagador: "a@b.cl" }));
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/hasta \$5\.000/);
    expect(h.crear).not.toHaveBeenCalled();
    expect((await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "5.000", emailPagador: "a@b.cl" }))).ok).toBe(true);
  });

  it("no crea cobros para libretas ajenas ni sin email", async () => {
    expect((await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ajena", monto: "1000", emailPagador: "a@b.cl" }))).ok).toBe(false);
    expect((await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "1000", emailPagador: "" }))).errores?.emailPagador).toBeDefined();
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("propaga el error de crearCobroInterno", async () => {
    h.crear.mockResolvedValue({ ok: false, motivo: "limite", mensaje: "Llegaste al máximo de 20 cobros por hora." });
    const r = await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "1000", emailPagador: "a@b.cl" }));
    expect(r).toMatchObject({ ok: false, mensaje: "Llegaste al máximo de 20 cobros por hora." });
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe("listarLibretas", () => {
  it("muestra solo mis libretas con el saldo que descuenta los cobros pagados", async () => {
    h.fs.sembrar("charges", "c-otro", cobro("c-otro", "u-otro", "l-ana", 9_000, "pagado"));
    const vistas = await listarLibretas("u-cami");
    expect(vistas.map((v) => v.id)).toEqual(["l-ana"]);
    expect(vistas[0]!.saldo).toMatchObject({ saldoLibreta: 20_000, abonadoPorLink: 5_000, saldo: 15_000 });
    expect(vistas[0]!.movimientos[0]).toMatchObject({ id: "c-pagado", tipo: "abono", porLink: true });
  });

  it("no lista libretas de otro uid", async () => {
    await expect(listarLibretas("u-otro")).rejects.toThrow("No autorizado");
  });
});

describe("auditoría", () => {
  it("los motivos son códigos, sin nombres ni montos", async () => {
    await crearClienteFiado(null, formulario({ nombre: "Rosa", tope: "10000" }));
    await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "Pan" }));
    await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "99999", detalle: "" }));
    await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "500", detalle: "" }));
    const eventos = auditoria();
    expect(eventos).toHaveLength(4);
    for (const e of eventos) expect(e.motivo).toMatch(/^[a-z_]+$/);
    expect(cadenaValida("u-cami")).toBe(true);
  });
});

describe("idempotencia de cargos y abonos", () => {
  it("un doble envío del mismo cargo anota y audita una sola vez", async () => {
    const key = randomUUID();
    const campos = { ledgerId: "l-ana", monto: "1.000", detalle: "Pan", idempotencyKey: key };
    const [a, b] = [await anotarFiado(null, formulario(campos)), await anotarFiado(null, formulario(campos))];
    expect(a.ok && b.ok).toBe(true);
    const l = leerLibreta("l-ana");
    expect(l.saldo).toBe(21_000);
    expect(l.movimientos.filter((m) => m.id === `mov-${key}`)).toHaveLength(1);
    expect(auditoria().filter((e) => e.accion === "fiado.cargo")).toHaveLength(1);
  });

  it("un doble envío del mismo abono descuenta una sola vez", async () => {
    const campos = { ledgerId: "l-ana", monto: "1.000", detalle: "", idempotencyKey: randomUUID() };
    await registrarAbono(null, formulario(campos));
    await registrarAbono(null, formulario(campos));
    expect(leerLibreta("l-ana").saldo).toBe(19_000);
    expect(auditoria().filter((e) => e.accion === "fiado.abono")).toHaveLength(1);
  });

  it("sin idempotencyKey válido no se escribe nada", async () => {
    const r = await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "", idempotencyKey: "no-es-uuid" }));
    expect(r.errores?.idempotencyKey).toBeDefined();
    expect(h.fs.commits).toHaveLength(0);
  });
});

describe("abono en efectivo con links abiertos", () => {
  it("no supera lo que debe menos los links que siguen pagables", async () => {
    h.fs.sembrar("charges", "c-abierto", cobro("c-abierto", "u-cami", "l-ana", 10_000, "enviado"));
    // Debe 15.000 (20.000 − 5.000 pagado) y hay 10.000 en links abiertos → máximo 5.000 en efectivo.
    const r = await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "6.000", detalle: "" }));
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/links por \$10\.000 sin pagar/);
    expect(r.mensaje).toMatch(/hasta \$5\.000/);
    expect(auditoria().at(-1)).toMatchObject({ accion: "fiado.abono", resultado: "rechazado", motivo: "abono_mayor_que_saldo_con_links" });
    expect((await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "5.000", detalle: "" }))).ok).toBe(true);
  });
});

describe("sin RUT ni teléfono en nombre y detalle", () => {
  it.each([
    ["nombre", { nombre: "Ana 912345678", tope: "" }],
    ["nombre", { nombre: "Ana 9 1234 5678", tope: "" }],
    ["nombre", { nombre: "Pepe 12.345.678-5", tope: "" }],
    ["nombre", { nombre: "Pepe 1.234.567-K", tope: "" }],
  ])("rechaza %s %o", async (campo, campos) => {
    const r = await crearClienteFiado(null, formulario(campos));
    expect(r.errores?.[campo as "nombre"]).toBe("No anotes RUT ni teléfono aquí");
  });

  it("también en el detalle del movimiento", async () => {
    const r = await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "fono +56 9 8765 4321" }));
    expect(r.errores?.detalle).toBe("No anotes RUT ni teléfono aquí");
    const r2 = await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "RUT 12345678-5" }));
    expect(r2.errores?.detalle).toBe("No anotes RUT ni teléfono aquí");
    expect(h.fs.commits).toHaveLength(0);
    expect((await anotarFiado(null, formulario({ ledgerId: "l-ana", monto: "1000", detalle: "3 panes de 1.500" }))).ok).toBe(true);
  });
});

describe("reserva de Cobrar con link", () => {
  const diferido = () => {
    let resolver!: (v: unknown) => void;
    const promesa = new Promise((r) => (resolver = r));
    return { promesa, resolver };
  };
  const idem = () => h.fs.docs("idempotency");

  it("dos links concurrentes: solo uno pasa", async () => {
    const d = diferido();
    let llamado!: () => void;
    const enPayku = new Promise<void>((r) => (llamado = r));
    h.crear.mockImplementation(async () => {
      llamado();
      await d.promesa;
      return { ok: true, cobro: { id: "chg-a", referencia: "KUA-AAAAAA", url: "https://des.payku.cl/a" } };
    });
    const a = cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "15.000", emailPagador: "a@b.cl" }));
    await enPayku; // A ya reservó y está esperando a Payku
    const b = await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "15.000", emailPagador: "a@b.cl" }));
    expect(b.ok).toBe(false);
    expect(b.mensaje).toMatch(/otro link/);
    d.resolver(undefined);
    expect((await a).ok).toBe(true);
    expect(h.crear).toHaveBeenCalledTimes(1);
    expect(Object.keys(idem()).some((id) => id.includes("lock-fiado"))).toBe(false); // reserva liberada
  });

  it("un doble envío con la misma key devuelve el mismo cobro sin crear otro", async () => {
    const campos = { ledgerId: "l-ana", monto: "1.000", emailPagador: "a@b.cl", idempotencyKey: randomUUID() };
    const r1 = await cobrarFiadoConLink(null, formulario(campos));
    const r2 = await cobrarFiadoConLink(null, formulario(campos));
    expect(r1.cobro).toEqual(r2.cobro);
    expect(h.crear).toHaveBeenCalledTimes(1);
    expect(idem()[`u-cami_${campos.idempotencyKey}`]).toMatchObject({ estado: "listo", cobro: { id: "chg-nuevo" } });
  });

  it("si Payku falla, libera la reserva y la key para reintentar", async () => {
    h.crear.mockResolvedValueOnce({ ok: false, motivo: "proveedor", mensaje: "No pudimos crear el link de cobro." });
    const campos = { ledgerId: "l-ana", monto: "1.000", emailPagador: "a@b.cl", idempotencyKey: randomUUID() };
    expect((await cobrarFiadoConLink(null, formulario(campos))).ok).toBe(false);
    expect(idem()).toEqual({});
    expect((await cobrarFiadoConLink(null, formulario(campos))).ok).toBe(true);
  });

  it("un abono en efectivo mientras se crea un link descuenta lo reservado", async () => {
    const d = diferido();
    let llamado!: () => void;
    const enPayku = new Promise<void>((r) => (llamado = r));
    h.crear.mockImplementation(async () => {
      llamado();
      await d.promesa;
      return { ok: true, cobro: { id: "chg-a", referencia: "KUA-AAAAAA", url: "https://des.payku.cl/a" } };
    });
    // Debe 15.000 (20.000 − 5.000 pagado). El link reserva 10.000 → máximo 5.000 en efectivo.
    const link = cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "10.000", emailPagador: "a@b.cl" }));
    await enPayku;
    const r = await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "6.000", detalle: "" }));
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/creando un link por \$10\.000/);
    expect(r.mensaje).toMatch(/hasta \$5\.000/);
    expect(auditoria().at(-1)).toMatchObject({ accion: "fiado.abono", resultado: "rechazado", motivo: "abono_con_link_en_creacion" });
    expect((await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "5.000", detalle: "" }))).ok).toBe(true);
    d.resolver(undefined);
    expect((await link).ok).toBe(true);
  });

  it("una reserva con monto inválido se ignora (no deja el máximo en NaN)", async () => {
    h.fs.sembrar("idempotency", "u-cami_lock-fiado-l-ana", { ownerUid: "u-cami", ledgerId: "l-ana", key: randomUUID(), monto: Number.NaN, hasta: T0 + 60_000 });
    const r = await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "16.000", detalle: "" }));
    expect(r.ok).toBe(false); // debe 15.000: el tope normal sigue aplicando
    expect((await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "15.000", detalle: "" }))).ok).toBe(true);
  });

  it("una reserva vencida no limita el abono", async () => {
    h.fs.sembrar("idempotency", "u-cami_lock-fiado-l-ana", { ownerUid: "u-cami", ledgerId: "l-ana", key: randomUUID(), monto: 15_000, hasta: T0 - 1 });
    expect((await registrarAbono(null, formulario({ ledgerId: "l-ana", monto: "15.000", detalle: "" }))).ok).toBe(true);
  });

  it("una reserva vencida no bloquea", async () => {
    h.fs.sembrar("idempotency", "u-cami_lock-fiado-l-ana", { ownerUid: "u-cami", ledgerId: "l-ana", key: randomUUID(), monto: 1, hasta: T0 - 1 });
    expect((await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "1.000", emailPagador: "a@b.cl" }))).ok).toBe(true);
  });
});

describe("saldo no confiable", () => {
  it("si los cobros llegan al límite, se bloquea Cobrar con link y se marca en la lista", async () => {
    for (let i = 0; i < 2_000; i++) h.fs.sembrar("charges", `r${i}`, cobro(`r${i}`, "u-cami", "l-ana", 1_000, "rechazado"));
    const vistas = await listarLibretas("u-cami");
    expect(vistas[0]!.saldoConfiable).toBe(false);
    const r = await cobrarFiadoConLink(null, formulario({ ledgerId: "l-ana", monto: "1.000", emailPagador: "a@b.cl" }));
    expect(r.ok).toBe(false);
    expect(h.crear).not.toHaveBeenCalled();
  });

  it("con pocos cobros el saldo es confiable", async () => {
    expect((await listarLibretas("u-cami"))[0]!.saldoConfiable).toBe(true);
  });
});
