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

  it("count() cuenta con filtros y respeta limit", async () => {
    const db = h.fs.db;
    expect((await db.collection("charges").where("ownerUid", "==", "u1").count().get()).data().count).toBe(1);
    expect((await db.collection("charges").where("monto", "in", [10, 20]).count().get()).data().count).toBe(2);
    expect((await db.collection("charges").limit(1).count().get()).data().count).toBe(1);
    expect((await db.collection("charges").where("ownerUid", "==", "nadie").count().get()).data().count).toBe(0);
  });

  it("select proyecta los campos pedidos (también anidados) y getAll acepta fieldMask", async () => {
    h.fs.sembrar("charges", "c", { ownerUid: "u1", monto: 5, origen: { tipo: "fiado", id: "l1" } });
    const snap = await h.fs.db.collection("charges").where("monto", "==", 5).select("monto", "origen.tipo").get();
    expect(snap.docs[0]?.data()).toEqual({ monto: 5, origen: { tipo: "fiado" } });
    const [a, nada] = await h.fs.db.getAll(h.fs.db.collection("charges").doc("a"), h.fs.db.collection("charges").doc("zzz"), { fieldMask: ["monto"] });
    expect(a?.data()).toEqual({ monto: 10 });
    expect(nada?.exists).toBe(false);
  });

  it("cuenta lecturas como Firestore: una por documento, mínimo una por consulta; count una por cada 1.000", async () => {
    const db = h.fs.db;
    h.fs.reiniciarLecturas();
    await db.collection("charges").get(); // 2 documentos
    expect(h.fs.lecturas).toBe(2);
    await db.collection("charges").where("ownerUid", "==", "nadie").get(); // vacía: 1
    expect(h.fs.lecturas).toBe(3);
    await db.collection("charges").count().get();
    expect(h.fs.lecturas).toBe(4);
    await db.getAll(db.collection("charges").doc("a"), db.collection("charges").doc("zzz"));
    await db.collection("charges").doc("a").get();
    expect(h.fs.lecturas).toBe(7);
    for (let i = 0; i < 1500; i++) h.fs.sembrar("x", `d${i}`, { n: i });
    h.fs.reiniciarLecturas();
    expect((await db.collection("x").count().get()).data().count).toBe(1500);
    expect(h.fs.lecturas).toBe(2);
  });

  it("fallarConsultasEn hace fallar toda lectura de esa colección", async () => {
    h.fs.fallarConsultasEn("charges");
    await expect(h.fs.db.collection("charges").get()).rejects.toThrow(/UNAVAILABLE/);
    await expect(h.fs.db.collection("charges").count().get()).rejects.toThrow(/UNAVAILABLE/);
    await expect(h.fs.db.collection("charges").doc("a").get()).rejects.toThrow(/UNAVAILABLE/);
    await expect(h.fs.db.collection("otra").get()).resolves.toBeDefined();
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
