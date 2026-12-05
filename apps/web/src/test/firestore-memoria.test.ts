import { beforeEach, describe, expect, it, vi } from "vitest";
import { verificarCadena } from "@kuadrai/crypto";
import type { AuditEvent } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "./firestore-memoria";

const h = vi.hoisted(() => ({ fs: null as unknown as FirestoreMemoria }));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db }));

const { registrarAuditoria, registrarEnTransaccion, leerCabeza } = await import("@/lib/audit/registrar");

const entrada = (accion: string) => ({
  ownerUid: "u1",
  actor: { tipo: "usuario" as const, id: "u1" },
  accion,
  recurso: { coleccion: "charges", id: "c1" },
  resultado: "ok" as const,
});

describe("firestore en memoria", () => {
  beforeEach(() => {
    h.fs = crearFirestoreMemoria({ charges: { a: { ownerUid: "u1", monto: 10, creadoEn: 2 }, b: { ownerUid: "u2", monto: 20, creadoEn: 1 } } });
  });

  it("consulta con where, orderBy y limit", async () => {
    const db = h.fs.db;
    const todos = await db.collection("charges").orderBy("creadoEn", "desc").get();
    expect(todos.docs.map((d) => d.id)).toEqual(["a", "b"]);
    const u1 = await db.collection("charges").where("ownerUid", "==", "u1").get();
    expect(u1.size).toBe(1);
    const enLista = await db.collection("charges").where("monto", "in", [20, 30]).limit(5).get();
    expect(enLista.docs[0]?.id).toBe("b");
    const mayor = await db.collection("charges").where("monto", ">", 10).get();
    expect(mayor.docs.map((d) => d.id)).toEqual(["b"]);
  });

  it("la transacción es atómica: si el callback lanza, no escribe nada", async () => {
    await expect(
      h.fs.db.runTransaction(async (tx) => {
        tx.set(h.fs.db.collection("charges").doc("c"), { x: 1 });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(h.fs.leer("charges", "c")).toBeUndefined();
    expect(h.fs.commits).toHaveLength(0);
  });

  it("exige leer antes de escribir dentro de la transacción", async () => {
    await expect(
      h.fs.db.runTransaction(async (tx) => {
        tx.set(h.fs.db.collection("charges").doc("c"), { x: 1 });
        await tx.get(h.fs.db.collection("charges").doc("a"));
      }),
    ).rejects.toThrow(/lecturas/);
  });

  it("create sobre un documento existente aborta el lote completo", async () => {
    await expect(
      h.fs.db.runTransaction(async (tx) => {
        tx.set(h.fs.db.collection("charges").doc("nuevo"), { x: 1 });
        tx.create(h.fs.db.collection("charges").doc("a"), { x: 2 });
      }),
    ).rejects.toThrow(/ALREADY_EXISTS/);
    expect(h.fs.leer("charges", "nuevo")).toBeUndefined();
  });

  it("set con merge mezcla en profundidad y update exige que exista", async () => {
    await h.fs.db.collection("rateLimits").doc("u1").set({ siiSync: { n: 1, ventanaInicio: 5 } }, { merge: true });
    await h.fs.db.collection("rateLimits").doc("u1").set({ crearCobro: { n: 2, ventanaInicio: 6 } }, { merge: true });
    expect(h.fs.leer("rateLimits", "u1")).toEqual({ siiSync: { n: 1, ventanaInicio: 5 }, crearCobro: { n: 2, ventanaInicio: 6 } });
    await expect(h.fs.db.collection("charges").doc("zzz").update({ x: 1 })).rejects.toThrow(/NOT_FOUND/);
  });

  it("fallarProximoCommit simula una transacción que no confirma", async () => {
    h.fs.fallarProximoCommit();
    await expect(h.fs.db.runTransaction(async (tx) => void tx.set(h.fs.db.collection("charges").doc("c"), {}))).rejects.toThrow("ABORTED");
    expect(h.fs.leer("charges", "c")).toBeUndefined();
  });

  it("funciona con el registrador real de auditoría y la cadena verifica", async () => {
    await registrarAuditoria(entrada("cobro.crear"));
    await h.fs.db.runTransaction(async (tx) => {
      const cabeza = await leerCabeza(tx as never, "u1");
      tx.set(h.fs.db.collection("charges").doc("a"), { ownerUid: "u1", monto: 11 });
      registrarEnTransaccion(tx as never, entrada("cobro.estado"), cabeza);
    });
    const eventos = Object.values(h.fs.docs("audit")) as AuditEvent[];
    eventos.sort((x, y) => x.id.localeCompare(y.id));
    expect(eventos.map((e) => e.accion)).toEqual(["cobro.crear", "cobro.estado"]);
    const cabeza = h.fs.leer("auditHeads", "u1") as { hash: string; n: number };
    expect(cabeza.n).toBe(2);
    expect(verificarCadena(eventos, { cabezaEsperada: cabeza.hash }).ok).toBe(true);
    // El cambio y su evento quedaron en el mismo lote.
    const lote = h.fs.commits.at(-1)!;
    expect(lote.map((w) => w.col).sort()).toEqual(["audit", "auditHeads", "charges"]);
  });
});
