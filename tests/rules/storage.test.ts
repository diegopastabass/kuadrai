import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, it } from "vitest";
import { assertFails, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { getBytes, ref, uploadString } from "firebase/storage";

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-kuadrai",
    storage: { rules: readFileSync("storage.rules", "utf8"), host: "127.0.0.1", port: 9199 },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadString(ref(ctx.storage(), "users/ana/cartola.csv"), "fecha,monto\n");
  });
});
afterAll(() => env.cleanup());

describe("storage deny-by-default", () => {
  it("nadie lee, ni anónimo ni el dueño", async () => {
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), "users/ana/cartola.csv")));
    await assertFails(getBytes(ref(env.authenticatedContext("ana").storage(), "users/ana/cartola.csv")));
  });
  it("nadie escribe, ni anónimo ni el dueño", async () => {
    await assertFails(uploadString(ref(env.unauthenticatedContext().storage(), "x.txt"), "x"));
    await assertFails(uploadString(ref(env.authenticatedContext("ana").storage(), "users/ana/nuevo.csv"), "x"));
  });
});
