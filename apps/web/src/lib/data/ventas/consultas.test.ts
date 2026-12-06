/**
 * T-46: la vista de ventas por chat expone `pagadorEmailEsPropio` (aditivo) para
 * que la interfaz pida el correo del comprador o comparta el link. Firestore en
 * memoria; se reemplazan la sesión y el Admin SDK.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearFirestoreMemoria, type Datos, type FirestoreMemoria } from "@/test/firestore-memoria";

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: { uid: "u-cami", roles: ["pyme"] } as { uid: string; roles: string[] } | null,
}));
vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { url: "/login?next=%2Fventas" });
    return h.sesion;
  },
}));

const { listarVentas } = await import("./consultas");

const T0 = Date.parse("2026-12-05T15:00:00Z");

function venta(id: string, extra: Datos = {}, ownerUid = "u-cami"): Datos {
  return {
    id,
    ownerUid,
    creadoEn: T0,
    actualizadoEn: T0,
    referencia: `KUA-${id.toUpperCase().padEnd(6, "X").slice(0, 6)}`,
    provider: "mock",
    url: `https://des.payku.cl/${id}`,
    monto: 36_000,
    asunto: "Venta: 3 × torta",
    estado: "enviado",
    origen: { tipo: "venta_chat", id },
    ...extra,
  };
}

beforeEach(() => {
  h.sesion = { uid: "u-cami", roles: ["pyme"] };
  h.fs = crearFirestoreMemoria();
});

describe("listarVentas: pagadorEmailEsPropio", () => {
  it("lo expone en true cuando el cobro lo trae (venta por WhatsApp sin correo del comprador)", async () => {
    h.fs.sembrar("charges", "wa", venta("wa", { pagadorEmailEsPropio: true }));
    const [fila] = await listarVentas("u-cami");
    expect(fila).toMatchObject({ id: "wa", pagadorEmailEsPropio: true, url: "https://des.payku.cl/wa" });
  });

  it("sin el campo o en false, la fila no trae la clave (vistas antiguas siguen iguales)", async () => {
    h.fs.sembrar("charges", "sin", venta("sin", { creadoEn: T0 - 2 }));
    h.fs.sembrar("charges", "falso", venta("falso", { creadoEn: T0 - 1, pagadorEmailEsPropio: false }));
    const filas = await listarVentas("u-cami");
    expect(filas.map((f) => f.id)).toEqual(["falso", "sin"]);
    for (const f of filas) expect(f).not.toHaveProperty("pagadorEmailEsPropio");
  });

  it("un valor corrupto (\"true\" en texto) invalida el documento: no se lista ni se muestra el aviso", async () => {
    h.fs.sembrar("charges", "roto", venta("roto", { pagadorEmailEsPropio: "true" }));
    expect(await listarVentas("u-cami")).toEqual([]);
  });

  it("no mezcla cobros que no son venta por chat ni de otro dueño", async () => {
    h.fs.sembrar("charges", "manual", venta("manual", { pagadorEmailEsPropio: true, origen: { tipo: "manual", id: "manual" } }));
    h.fs.sembrar("charges", "ajena", venta("ajena", { pagadorEmailEsPropio: true }, "u-otra"));
    expect(await listarVentas("u-cami")).toEqual([]);
  });

  it("rechaza pedir las ventas de otro uid (IDOR) y sin sesión redirige", async () => {
    await expect(listarVentas("u-otra")).rejects.toThrow("No autorizado");
    h.sesion = null;
    await expect(listarVentas("u-cami")).rejects.toThrow("NEXT_REDIRECT");
  });
});
