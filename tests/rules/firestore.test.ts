import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { collection, doc, getDoc, getDocs, query, setDoc, where } from "firebase/firestore";
import { OWNER_READ_COLLECTIONS, SERVER_ONLY_COLLECTIONS } from "../../packages/shared/src/schemas/collections";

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
    const db = ctx.firestore();
    await setDoc(doc(db, "users/ana"), { roles: ["freelancer"] });
    await setDoc(doc(db, "runs/r1"), { ownerUid: "ana" });
    await setDoc(doc(db, "runs/r1/steps/1"), { n: 1 });
    for (const c of OWNER_READ_COLLECTIONS) await setDoc(doc(db, `${c}/d1`), { ownerUid: "ana" });
    for (const c of SERVER_ONLY_COLLECTIONS) await setDoc(doc(db, `${c}/d1`), { ownerUid: "ana" });
  });
});

describe("users", () => {
  it("cada usuario lee solo su perfil y no lo escribe", async () => {
    await assertSucceeds(getDoc(doc(env.authenticatedContext("ana").firestore(), "users/ana")));
    await assertFails(getDoc(doc(env.authenticatedContext("pedro").firestore(), "users/ana")));
    await assertFails(setDoc(doc(env.authenticatedContext("ana").firestore(), "users/ana"), { roles: ["contador"] }));
  });
});

describe("rutRegistrados (T-55)", () => {
  it("nadie lee, lista ni crea registros de RUT, ni siquiera el uid dueño del registro", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `rutRegistrados/${"a".repeat(64)}`), { uid: "ana", creadoEn: 1 });
    });
    const db = env.authenticatedContext("ana").firestore();
    await assertFails(getDoc(doc(db, `rutRegistrados/${"a".repeat(64)}`)));
    await assertFails(getDocs(query(collection(db, "rutRegistrados"), where("uid", "==", "ana"))));
    await assertFails(setDoc(doc(db, `rutRegistrados/${"b".repeat(64)}`), { uid: "ana", creadoEn: 1 }));
    await assertFails(setDoc(doc(db, `rutRegistrados/${"a".repeat(64)}`), { uid: "ana", creadoEn: 2 }));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), `rutRegistrados/${"a".repeat(64)}`)));
  });
});

describe("runs/steps", () => {
  it("el dueño lee los pasos; otro no", async () => {
    await assertSucceeds(getDoc(doc(env.authenticatedContext("ana").firestore(), "runs/r1/steps/1")));
    await assertFails(getDoc(doc(env.authenticatedContext("pedro").firestore(), "runs/r1/steps/1")));
  });
});

describe.each(OWNER_READ_COLLECTIONS.map((c) => [c]))("%s", (c) => {
  it("el dueño lee", async () => {
    await assertSucceeds(getDoc(doc(env.authenticatedContext("ana").firestore(), `${c}/d1`)));
  });
  it("otro usuario no lee", async () => {
    await assertFails(getDoc(doc(env.authenticatedContext("pedro").firestore(), `${c}/d1`)));
  });
  it("anónimo no lee", async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), `${c}/d1`)));
  });
  it("listar solo funciona filtrando por el propio ownerUid", async () => {
    const db = env.authenticatedContext("ana").firestore();
    await assertSucceeds(getDocs(query(collection(db, c), where("ownerUid", "==", "ana"))));
    await assertFails(getDocs(collection(db, c)));
    await assertFails(getDocs(query(collection(env.authenticatedContext("pedro").firestore(), c), where("ownerUid", "==", "ana"))));
  });
  it("nadie escribe desde el cliente (ni el dueño)", async () => {
    await assertFails(setDoc(doc(env.authenticatedContext("ana").firestore(), `${c}/d1`), { ownerUid: "ana", x: 1 }));
    await assertFails(setDoc(doc(env.authenticatedContext("ana").firestore(), `${c}/nuevo`), { ownerUid: "ana" }));
  });
});

describe("subcolecciones y escrituras de infraestructura", () => {
  it("una subcolección bajo una colección de dueño está cerrada", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "charges/d1/notas/n1"), { ownerUid: "ana" });
    });
    await assertFails(getDoc(doc(env.authenticatedContext("ana").firestore(), "charges/d1/notas/n1")));
  });
  it("nadie escribe pasos de una corrida ni crea su propio perfil desde el cliente", async () => {
    await assertFails(setDoc(doc(env.authenticatedContext("ana").firestore(), "runs/r1/steps/2"), { n: 2 }));
    await assertFails(setDoc(doc(env.authenticatedContext("pedro").firestore(), "users/pedro"), { roles: ["pyme"] }));
  });
});

describe("solo servidor y deny-by-default", () => {
  it.each(SERVER_ONLY_COLLECTIONS.map((c) => [c]))("%s está cerrada incluso para el dueño (leer, listar y escribir)", async (c) => {
    const db = env.authenticatedContext("ana").firestore();
    await assertFails(getDoc(doc(db, `${c}/d1`)));
    await assertFails(getDocs(query(collection(db, c), where("ownerUid", "==", "ana"))));
    await assertFails(setDoc(doc(db, `${c}/ana_x`), { ownerUid: "ana" }));
  });
  it("colecciones no declaradas están cerradas", async () => {
    await assertFails(getDoc(doc(env.authenticatedContext("ana").firestore(), "secretos/d1")));
  });
});
