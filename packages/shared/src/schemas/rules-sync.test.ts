import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { OWNER_READ_COLLECTIONS, SERVER_ONLY_COLLECTIONS } from "./collections";

const rules = readFileSync(fileURLToPath(new URL("../../../../firestore.rules", import.meta.url)), "utf8");
const declaradas = /OWNER_COLLECTIONS: \[([^\]]*)\]/.exec(rules)?.[1]?.match(/'([^']+)'/g)?.map((s) => s.slice(1, -1)) ?? [];

describe("firestore.rules ↔ COLLECTIONS", () => {
  it("cada colección de dueño (salvo runs, que tiene regla propia) está en las reglas", () => {
    for (const c of OWNER_READ_COLLECTIONS.filter((c) => c !== "runs")) expect(declaradas).toContain(c);
  });
  it("las reglas no abren colecciones que no estén en la lista", () => {
    for (const c of declaradas) expect(OWNER_READ_COLLECTIONS as readonly string[]).toContain(c);
  });
  it("las colecciones solo-servidor no aparecen como de dueño", () => {
    for (const c of SERVER_ONLY_COLLECTIONS) expect(declaradas).not.toContain(c);
  });
});
