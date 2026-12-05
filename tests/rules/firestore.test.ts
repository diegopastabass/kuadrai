import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc } from "firebase/firestore";

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-kuadrai",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "runs/r1"), { ownerUid: "ana" });
    await setDoc(doc(ctx.firestore(), "runs/r1/steps/1"), { n: 1 });
    await setDoc(doc(ctx.firestore(), "audit/a1"), { x: 1 });
  });
});

describe("runs", () => {
  it("el dueño puede leer su corrida y sus pasos", async () => {
    const db = env.authenticatedContext("ana").firestore();
    await assertSucceeds(getDoc(doc(db, "runs/r1")));
    await assertSucceeds(getDoc(doc(db, "runs/r1/steps/1")));
  });
  it("otro usuario no puede leerla", async () => {
    const db = env.authenticatedContext("pedro").firestore();
    await assertFails(getDoc(doc(db, "runs/r1")));
    await assertFails(getDoc(doc(db, "runs/r1/steps/1")));
  });
  it("nadie escribe desde el cliente", async () => {
    const db = env.authenticatedContext("ana").firestore();
    await assertFails(setDoc(doc(db, "runs/r1"), { ownerUid: "ana", hack: true }));
  });
});

describe("deny-by-default", () => {
  it("anónimo no lee nada", async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "runs/r1")));
  });
  it("colecciones no declaradas están cerradas", async () => {
    const db = env.authenticatedContext("ana").firestore();
    await assertFails(getDoc(doc(db, "audit/a1")));
    await assertFails(setDoc(doc(db, "mandates/m1"), { maxClp: 1 }));
  });
});
