import { describe, expect, it } from "vitest";
import { AuditEventSchema, type AuditEvent } from "@kuadrai/shared";
import { encadenarEvento, GENESIS_HASH, hashEvento, jsonCanonico, verificarCadena } from "./audit-chain";

function cadena(n: number): AuditEvent[] {
  const out: AuditEvent[] = [];
  let prev = GENESIS_HASH;
  for (let i = 0; i < n; i++) {
    const ev = encadenarEvento(
      {
        id: `ev-${i}`,
        ownerUid: "uid-1",
        creadoEn: 1_700_000_000_000 + i,
        actualizadoEn: 1_700_000_000_000 + i,
        actor: { tipo: "agente", id: "cobro" },
        accion: "cobro.preparar",
        recurso: { coleccion: "cobros", id: `c-${i}` },
        resultado: "ok",
      },
      prev,
    );
    out.push(ev);
    prev = ev.hash;
  }
  return out;
}

describe("auditoría encadenada", () => {
  it("GENESIS_HASH son 64 ceros", () => {
    expect(GENESIS_HASH).toBe("0".repeat(64));
  });

  it("una cadena válida pasa y sus eventos validan con Zod", () => {
    const c = cadena(4);
    expect(verificarCadena(c)).toEqual({ ok: true });
    expect(verificarCadena([])).toEqual({ ok: true });
    for (const ev of c) expect(AuditEventSchema.safeParse(ev).success).toBe(true);
    expect(c[0]!.prevHash).toBe(GENESIS_HASH);
  });

  it("el JSON canónico no depende del orden de las claves ni del campo hash", () => {
    expect(jsonCanonico({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: 2 } })).toBe(
      '{"a":{"c":2,"d":[1,{"y":2,"z":1}]},"b":1}',
    );
    const [ev] = cadena(1);
    const { hash, ...sinHash } = ev!;
    const reordenado = Object.fromEntries(Object.entries(sinHash).reverse()) as Omit<AuditEvent, "hash">;
    expect(hashEvento(reordenado, GENESIS_HASH)).toBe(hash);
    expect(hashEvento(ev!, GENESIS_HASH)).toBe(hash);
  });

  it("detecta un evento alterado", () => {
    const c = cadena(4);
    c[2] = { ...c[2]!, resultado: "rechazado" };
    expect(verificarCadena(c)).toEqual({ ok: false, indice: 2 });
  });

  it("detecta un campo anidado alterado", () => {
    const c = cadena(3);
    c[1] = { ...c[1]!, recurso: { coleccion: "cobros", id: "otro" } };
    expect(verificarCadena(c)).toEqual({ ok: false, indice: 1 });
  });

  it("detecta un evento alterado con hash recalculado (rompe el siguiente)", () => {
    const c = cadena(4);
    const resto: Partial<AuditEvent> = { ...c[1]! };
    delete resto.hash;
    delete resto.prevHash;
    c[1] = encadenarEvento(
      { ...(resto as Omit<AuditEvent, "hash" | "prevHash">), accion: "otra.accion" },
      c[1]!.prevHash,
    );
    expect(verificarCadena(c)).toEqual({ ok: false, indice: 2 });
  });

  it("detecta eventos reordenados", () => {
    const c = cadena(4);
    [c[1], c[2]] = [c[2]!, c[1]!];
    expect(verificarCadena(c)).toEqual({ ok: false, indice: 1 });
  });

  it("detecta un evento eliminado al medio o al inicio", () => {
    const c = cadena(4);
    expect(verificarCadena([c[0]!, c[2]!, c[3]!])).toEqual({ ok: false, indice: 1 });
    expect(verificarCadena(c.slice(1))).toEqual({ ok: false, indice: 0 });
    expect(verificarCadena(c.slice(1), { inicio: c[0]!.hash })).toEqual({ ok: true });
  });
});

describe("auditoría encadenada: endurecimiento", () => {
  it("detecta truncamiento del final con cabezaEsperada", () => {
    const c = cadena(4);
    const cabeza = c[3]!.hash;
    expect(verificarCadena(c, { cabezaEsperada: cabeza })).toEqual({ ok: true });
    expect(verificarCadena(c.slice(0, 3))).toEqual({ ok: true });
    expect(verificarCadena(c.slice(0, 3), { cabezaEsperada: cabeza })).toEqual({ ok: false, indice: 3 });
  });

  it("sin eventos compara cabezaEsperada contra inicio", () => {
    const c = cadena(2);
    expect(verificarCadena([], { cabezaEsperada: GENESIS_HASH })).toEqual({ ok: true });
    expect(verificarCadena([], { cabezaEsperada: c[1]!.hash })).toEqual({ ok: false, indice: 0 });
    expect(verificarCadena([], { inicio: c[1]!.hash, cabezaEsperada: c[1]!.hash })).toEqual({ ok: true });
  });

  it("jsonCanonico rechaza objetos no planos, números no finitos y bigint", () => {
    expect(() => jsonCanonico({ a: new Date(0) })).toThrow();
    expect(() => jsonCanonico({ a: new Map() })).toThrow();
    expect(() => jsonCanonico(new (class X {})())).toThrow();
    expect(() => jsonCanonico({ a: Number.NaN })).toThrow();
    expect(() => jsonCanonico({ a: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => jsonCanonico({ a: 1n })).toThrow();
    expect(() => jsonCanonico({ a: () => 1 })).toThrow();
    expect(jsonCanonico(Object.assign(Object.create(null) as object, { b: 1, a: 2 }))).toBe('{"a":2,"b":1}');
  });

  it("un evento que no valida con AuditEventSchema es inválido en su índice", () => {
    const c = cadena(3);
    // Se recalcula el hash para que solo falle la validación del esquema.
    const malo = { ...c[1]!, accion: "" };
    malo.hash = hashEvento(malo, malo.prevHash);
    expect(verificarCadena([c[0]!, malo])).toEqual({ ok: false, indice: 1 });
  });

  it("un evento con un valor no serializable es inválido en su índice", () => {
    const c = cadena(2);
    const raro = { ...c[1]!, motivo: undefined, extra: 1n } as unknown as AuditEvent;
    expect(verificarCadena([c[0]!, raro])).toEqual({ ok: false, indice: 1 });
  });

  it("una clave propia __proto__ cambia el JSON canónico", () => {
    const conProto = JSON.parse('{"a":1,"__proto__":{"x":1}}') as unknown;
    expect(jsonCanonico(conProto)).not.toBe(jsonCanonico({ a: 1 }));
  });
});
