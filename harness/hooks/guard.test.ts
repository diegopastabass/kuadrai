import { describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs sin tipos
import { revisar } from "./guard.mjs";

const bloquea = (command: string) => revisar({ command }) !== null;

describe("hook guard", () => {
  it.each([
    "cat .env",
    'cat ".env"',
    "cat './apps/web/.env.local'",
    "type .env.production",
    "git push --force",
    "git push -f origin main",
    "git push origin +main",
    "git commit -n -m x",
    "git commit -am x --no-verify",
    "git reset --hard HEAD~1",
    "firebase deploy",
    "pnpm exec firebase deploy --only hosting",
    "pnpm --filter web exec firebase deploy",
    "npx firebase apphosting:rollouts:create kuadrai",
    "./node_modules/.bin/firebase deploy",
    "echo hola && git push --force",
  ])("bloquea: %s", (c) => expect(bloquea(c)).toBe(true));

  it.each([
    "cat .env.example",
    "git push",
    "git push origin main",
    'git commit -m "no usar git push --force ni firebase deploy"',
    "git commit -m x",
    "pnpm --filter web lint",
    "firebase emulators:start",
    "grep -rn envelope packages",
  ])("permite: %s", (c) => expect(bloquea(c)).toBe(false));

  it("bloquea rutas .env* en Read/Edit/Write", () => {
    expect(revisar({ file_path: ["C:", "dev", "kuadrai", ".env"].join("\\") })).not.toBeNull();
    expect(revisar({ file_path: "apps/web/.env.local" })).not.toBeNull();
    expect(revisar({ file_path: ".env.example" })).toBeNull();
  });
});
