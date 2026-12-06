import { beforeEach, describe, expect, it, vi } from "vitest";
import { GENESIS_HASH, hashEvento, verificarCadena } from "@kuadrai/crypto";
import type { AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

/**
 * Bordes del registrador de auditoría (lo básico ya está en
 * `src/test/firestore-memoria.test.ts`): génesis, secuencia de ids, cadenas
 * independientes por usuario, cabeza parcial y atomicidad.
 */
const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria, uuid: vi.fn<() => string>() }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));
// `randomUUID` real salvo cuando un test fija el sufijo del id.
vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  return { ...real, randomUUID: () => h.uuid() };
});

const { registrarAuditoria, registrarEnTransaccion, leerCabeza } = await import("./registrar");

const entrada = (ownerUid: string, accion: string) => ({
  ownerUid,
  actor: { tipo: "usuario" as const, id: ownerUid },
  accion,
  recurso: { coleccion: "charges", id: "c1" },
  resultado: "ok" as const,
});

const eventosDe = (uid: string) =>
  (Object.values(h.fs.docs("audit")) as AuditEvent[]).filter((e) => e.ownerUid === uid).sort((a, b) => a.id.localeCompare(b.id));

const cabezaDe = (uid: string) => h.fs.leer("auditHeads", uid) as { ownerUid: string; hash: string; n: number } | undefined;

beforeEach(async () => {
  h.fs = crearFirestoreMemoria();
  const real = await vi.importActual<typeof import("node:crypto")>("node:crypto");
  h.uuid.mockReset().mockImplementation(() => real.randomUUID());
});

describe("leerCabeza", () => {
  it("sin cabeza parte en GENESIS con n = 0", async () => {
    const cabeza = await h.fs.db.runTransaction((tx) => leerCabeza(tx as never, "nadie"));
    expect(cabeza).toEqual({ hash: GENESIS_HASH, n: 0 });
  });

  it("cabeza parcial: completa lo que falte con GENESIS / 0", async () => {
    h.fs.sembrar("auditHeads", "u1", { ownerUid: "u1", n: 4 });
    h.fs.sembrar("auditHeads", "u2", { ownerUid: "u2", hash: "f".repeat(64) });
    const [c1, c2] = await h.fs.db.runTransaction(async (tx) => [await leerCabeza(tx as never, "u1"), await leerCabeza(tx as never, "u2")]);
    expect(c1).toEqual({ hash: GENESIS_HASH, n: 4 });
    expect(c2).toEqual({ hash: "f".repeat(64), n: 0 });
  });
});

describe("registrarAuditoria", () => {
  it("el primer evento de un usuario encadena desde GENESIS y deja la cabeza en n = 1", async () => {
    const ev = await registrarAuditoria(entrada("u1", "sesion.crear"));
    expect(ev.prevHash).toBe(GENESIS_HASH);
    expect(ev.hash).toBe(hashEvento(ev, GENESIS_HASH));
    expect(ev.id).toMatch(/^0000000001-[0-9a-f]{8}$/);
    expect(cabezaDe("u1")).toEqual({ ownerUid: "u1", hash: ev.hash, n: 1 });
    expect(h.fs.leer("audit", ev.id)).toEqual(ev);
  });

  it("los ids llevan la secuencia n con 10 dígitos y ordenan lexicográficamente", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push((await registrarAuditoria(entrada("u1", `accion.${i}`))).id);
    expect(ids.map((id) => id.slice(0, 10))).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(10, "0")));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(12);
    expect(cabezaDe("u1")?.n).toBe(12);
  });

  it("cada evento apunta al hash del anterior y la cadena verifica contra la cabeza", async () => {
    const a = await registrarAuditoria(entrada("u1", "a"));
    const b = await registrarAuditoria(entrada("u1", "b"));
    const c = await registrarAuditoria(entrada("u1", "c"));
    expect(b.prevHash).toBe(a.hash);
    expect(c.prevHash).toBe(b.hash);
    expect(verificarCadena(eventosDe("u1"), { cabezaEsperada: cabezaDe("u1")!.hash })).toEqual({ ok: true });
  });

  it("dos usuarios tienen cadenas independientes (cada una desde GENESIS y su propia n)", async () => {
    const a1 = await registrarAuditoria(entrada("u1", "a"));
    const b1 = await registrarAuditoria(entrada("u2", "a"));
    const a2 = await registrarAuditoria(entrada("u1", "b"));
    const b2 = await registrarAuditoria(entrada("u2", "b"));
    const b3 = await registrarAuditoria(entrada("u2", "c"));

    expect(a1.prevHash).toBe(GENESIS_HASH);
    expect(b1.prevHash).toBe(GENESIS_HASH);
    expect(a2.prevHash).toBe(a1.hash);
    expect(b2.prevHash).toBe(b1.hash);
    expect(b3.prevHash).toBe(b2.hash);
    expect(a2.id.startsWith("0000000002-")).toBe(true);
    expect(b3.id.startsWith("0000000003-")).toBe(true);

    expect(cabezaDe("u1")).toMatchObject({ n: 2, hash: a2.hash });
    expect(cabezaDe("u2")).toMatchObject({ n: 3, hash: b3.hash });
    expect(verificarCadena(eventosDe("u1"), { cabezaEsperada: cabezaDe("u1")!.hash }).ok).toBe(true);
    expect(verificarCadena(eventosDe("u2"), { cabezaEsperada: cabezaDe("u2")!.hash }).ok).toBe(true);
    // Mezclar cadenas rompe la verificación.
    expect(verificarCadena([a1, b2]).ok).toBe(false);
  });

  it("continúa una cadena existente desde la cabeza guardada", async () => {
    const previo = "a".repeat(64);
    h.fs.sembrar("auditHeads", "u1", { ownerUid: "u1", hash: previo, n: 41 });
    const ev = await registrarAuditoria(entrada("u1", "x"));
    expect(ev.prevHash).toBe(previo);
    expect(ev.id.startsWith("0000000042-")).toBe(true);
    expect(cabezaDe("u1")).toEqual({ ownerUid: "u1", hash: ev.hash, n: 42 });
  });

  it("copia los campos opcionales y fija creadoEn = actualizadoEn", async () => {
    const ev = await registrarAuditoria({ ...entrada("u1", "mandato.rechazo"), resultado: "rechazado" as const, motivo: "fuera_de_mandato", mandateId: "m1", traceId: "t1" });
    expect(ev).toMatchObject({ motivo: "fuera_de_mandato", mandateId: "m1", traceId: "t1", resultado: "rechazado" });
    expect(ev.creadoEn).toBe(ev.actualizadoEn);
    expect(typeof ev.creadoEn).toBe("number");
  });

  it("evento y cabeza van en el mismo lote; si el commit falla no queda ninguno", async () => {
    h.fs.fallarProximoCommit();
    await expect(registrarAuditoria(entrada("u1", "a"))).rejects.toThrow("ABORTED");
    expect(h.fs.docs("audit")).toEqual({});
    expect(cabezaDe("u1")).toBeUndefined();

    await registrarAuditoria(entrada("u1", "a"));
    const lote = h.fs.commits.at(-1)!;
    expect(lote.map((w) => `${w.op}:${w.col}`).sort()).toEqual(["create:audit", "set:auditHeads"]);
    expect(lote.every((w) => w.enTransaccion)).toBe(true);
  });
});

describe("registrarEnTransaccion", () => {
  it("usa la cabeza que recibe (no la relee) y devuelve el evento escrito", async () => {
    const cabeza = { hash: "b".repeat(64), n: 9 };
    const ev = await h.fs.db.runTransaction(async (tx) => registrarEnTransaccion(tx as never, entrada("u3", "x"), cabeza));
    expect(ev.prevHash).toBe(cabeza.hash);
    expect(ev.id.startsWith("0000000010-")).toBe(true);
    expect(h.fs.leer("audit", ev.id)).toEqual(ev);
    expect(cabezaDe("u3")).toEqual({ ownerUid: "u3", hash: ev.hash, n: 10 });
  });

  it("append-only: con una cabeza obsoleta y el mismo id, create aborta y no sobrescribe", async () => {
    h.uuid.mockReturnValue("deadbeef-0000-4000-8000-000000000000");
    const primero = await registrarAuditoria(entrada("u1", "a"));
    expect(primero.id).toBe("0000000001-deadbeef");
    const obsoleta = { hash: GENESIS_HASH, n: 0 };
    await expect(
      h.fs.db.runTransaction(async (tx) => {
        registrarEnTransaccion(tx as never, entrada("u1", "b"), obsoleta);
      }),
    ).rejects.toThrow(/ALREADY_EXISTS/);
    expect(h.fs.leer("audit", primero.id)).toEqual(primero);
    expect(cabezaDe("u1")).toMatchObject({ n: 1, hash: primero.hash });
  });
});
