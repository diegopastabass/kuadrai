import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { aadPara, crearSealer, EnvKeyWrapper, KekInvalidaError, SelloInvalidoError, VERSION_KEK_ENV } from "./index";
import { kekDePrueba, LocalKeyWrapper } from "./testing";

const kekB64 = (bytes = randomBytes(32)) => Buffer.from(bytes).toString("base64");
const envCon = (valor: string | undefined) => ({ KUADRAI_KEK_B64: valor });

describe("EnvKeyWrapper", () => {
  it("envuelve y desenvuelve una DEK con la versión env:v1", async () => {
    const w = new EnvKeyWrapper(envCon(kekB64()));
    expect(w.keyVersion).toBe(VERSION_KEK_ENV);
    expect(w.keyVersion).toBe("env:v1");
    const dek = new Uint8Array(32).fill(7);
    const wrapped = await w.wrap(dek);
    expect(wrapped).toHaveLength(12 + 16 + 32);
    expect(Buffer.from(await w.unwrap(wrapped, w.keyVersion))).toEqual(Buffer.from(dek));
  });

  it("round-trip completo con crearSealer y AAD uid:ruta", async () => {
    const sealer = crearSealer(new EnvKeyWrapper(envCon(kekB64())));
    const aad = aadPara("u1", "contrapartes/c1");
    const caja = await sealer.seal("11.111.111-1", aad);
    expect(caja.kmsKeyVersion).toBe("env:v1");
    expect(JSON.stringify(caja)).not.toContain("11.111.111-1");
    await expect(sealer.open(caja, aad)).resolves.toBe("11.111.111-1");
    await expect(sealer.open(caja, aadPara("u2", "contrapartes/c1"))).rejects.toBeInstanceOf(SelloInvalidoError);
  });

  it("acepta espacios alrededor (copiar/pegar del secreto)", () => {
    expect(() => new EnvKeyWrapper(envCon(`  ${kekB64()}\n`))).not.toThrow();
  });

  it.each<[string, string | undefined, string]>([
    ["ausente", undefined, "ausente"],
    ["vacía", "", "ausente"],
    ["solo espacios", "   ", "ausente"],
    ["corta (16 bytes)", Buffer.alloc(16, 1).toString("base64"), "largo"],
    ["31 bytes", Buffer.alloc(31, 1).toString("base64"), "largo"],
    ["33 bytes", Buffer.alloc(33, 1).toString("base64"), "largo"],
    ["larga (64 bytes)", Buffer.alloc(64, 1).toString("base64"), "largo"],
    ["no base64", "esto no es base64!!".padEnd(44, "?"), "formato"],
    ["base64url en vez de base64", Buffer.alloc(32, 0xfb).toString("base64url"), "formato"],
    // 64 caracteres hex son base64 válido, pero decodifican a 48 bytes.
    ["hex de 32 bytes en vez de base64", Buffer.alloc(32, 0xab).toString("hex"), "largo"],
    ["base64 con espacios internos", `${kekB64().slice(0, 20)} ${kekB64().slice(20)}`, "formato"],
  ])("rechaza la KEK %s", (_n, valor, motivo) => {
    expect(() => new EnvKeyWrapper(envCon(valor))).toThrow(KekInvalidaError);
    expect(() => new EnvKeyWrapper(envCon(valor))).toThrow(motivo);
  });

  it("rechaza la KEK de prueba del emulador aunque tenga 32 bytes", () => {
    const demo = Buffer.from(kekDePrueba()).toString("base64");
    expect(() => new EnvKeyWrapper(envCon(demo))).toThrow(/demo/);
  });

  it("el mensaje de error nunca incluye el valor leído", () => {
    const corta = Buffer.from("secreto-que-no-debe-salir").toString("base64");
    try {
      new EnvKeyWrapper(envCon(corta));
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(corta);
    }
  });

  it("con otra versión de KEK falla cerrado", async () => {
    const w = new EnvKeyWrapper(envCon(kekB64()));
    const wrapped = await w.wrap(new Uint8Array(32));
    await expect(w.unwrap(wrapped, "env:v2")).rejects.toThrow();
    await expect(w.unwrap(wrapped, "local/v1")).rejects.toThrow();
    await expect(w.unwrap(wrapped, "kms:v1")).rejects.toThrow();
  });

  it("otra KEK con la misma versión no abre (tag GCM)", async () => {
    const a = new EnvKeyWrapper(envCon(kekB64()));
    const b = new EnvKeyWrapper(envCon(kekB64()));
    const wrapped = await a.wrap(new Uint8Array(32).fill(3));
    await expect(b.unwrap(wrapped, "env:v1")).rejects.toThrow();
  });

  it("un box sellado con LocalKeyWrapper no abre con EnvKeyWrapper (ni aunque se le cambie la versión)", async () => {
    const local = crearSealer(new LocalKeyWrapper(kekDePrueba()));
    const env = crearSealer(new EnvKeyWrapper(envCon(kekB64())));
    const aad = aadPara("u1", "contrapartes/c1");
    const caja = await local.seal("dato", aad);
    expect(caja.kmsKeyVersion).toBe("local/v1");
    await expect(env.open(caja, aad)).rejects.toMatchObject({ codigo: "integridad" });
    await expect(env.open({ ...caja, kmsKeyVersion: "env:v1" }, aad)).rejects.toMatchObject({ codigo: "integridad" });
  });

  it("un box de EnvKeyWrapper no abre con LocalKeyWrapper", async () => {
    const local = crearSealer(new LocalKeyWrapper(kekDePrueba()));
    const env = crearSealer(new EnvKeyWrapper(envCon(kekB64())));
    const aad = aadPara("u1", "contrapartes/c1");
    const caja = await env.seal("dato", aad);
    await expect(local.open(caja, aad)).rejects.toMatchObject({ codigo: "integridad" });
  });

  it("DEK envuelta truncada falla cerrado", async () => {
    const w = new EnvKeyWrapper(envCon(kekB64()));
    await expect(w.unwrap(new Uint8Array(28), "env:v1")).rejects.toThrow();
  });
});
