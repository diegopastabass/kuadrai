import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aadPara } from "@kuadrai/crypto";
// Mismos valores que `@kuadrai/crypto/testing` (ESLint prohíbe importarlo en apps/web)
// y que usa el seed: si cambian, los blind index del seed dejan de calzar.
const PEPPER_BLIND_INDEX_DEMO = "kuadrai/seed/pepper-blind-index/solo-emuladores/v1";
const PEPPER_TOKENS_DEMO = "kuadrai/seed/pepper-tokens/solo-emuladores/v1";

/**
 * Sealer del servidor. `appAdmin` se mockea (no se inicializa el Admin SDK);
 * el mock fija FIRESTORE_EMULATOR_HOST como haría el real en modo emulador.
 * El módulo guarda el sealer en caché, por eso cada test lo reimporta.
 */
const h = vi.hoisted(() => ({ appAdmin: vi.fn() }));
vi.mock("@/lib/firebase/admin", () => ({ appAdmin: h.appAdmin }));

const VARIABLES = [
  "NEXT_PUBLIC_USE_EMULATORS",
  "FIREBASE_AUTH_EMULATOR_HOST",
  "FIRESTORE_EMULATOR_HOST",
  "K_SERVICE",
  "FIREBASE_APP_HOSTING",
  "GCLOUD_PROJECT",
  "FIREBASE_CONFIG",
  "KUADRAI_PEPPER_BLIND_INDEX",
  "KUADRAI_PEPPER_TOKENS",
];

async function cargar() {
  vi.resetModules();
  return import("./sealer");
}

function modoEmulador() {
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "true");
}

function modoPlataforma() {
  vi.stubEnv("NODE_ENV", "production");
}

beforeEach(() => {
  for (const v of VARIABLES) vi.stubEnv(v, undefined);
  vi.stubEnv("NODE_ENV", "test");
  h.appAdmin.mockReset().mockImplementation(() => {
    process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
    return {};
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("obtenerSealer en emulador", () => {
  beforeEach(modoEmulador);

  it("hace round-trip seal/open con la AAD de uid + ruta", async () => {
    const { obtenerSealer } = await cargar();
    const sealer = obtenerSealer();
    const aad = aadPara("u1", "contrapartes/c1");
    const caja = await sealer.seal("11.111.111-1", aad);
    expect(JSON.stringify(caja)).not.toContain("11.111.111-1");
    await expect(sealer.open(caja, aad)).resolves.toBe("11.111.111-1");
    expect(h.appAdmin).toHaveBeenCalledTimes(1);
  });

  it("con otra AAD (otro dueño u otro documento) no abre", async () => {
    const { obtenerSealer } = await cargar();
    const sealer = obtenerSealer();
    const caja = await sealer.seal("dato", aadPara("u1", "contrapartes/c1"));
    await expect(sealer.open(caja, aadPara("u2", "contrapartes/c1"))).rejects.toThrow();
    await expect(sealer.open(caja, aadPara("u1", "contrapartes/c2"))).rejects.toThrow();
  });

  it("guarda el sealer en caché: la segunda llamada no reinicializa", async () => {
    const { obtenerSealer } = await cargar();
    const a = obtenerSealer();
    const b = obtenerSealer();
    expect(b).toBe(a);
    expect(h.appAdmin).toHaveBeenCalledTimes(1);
  });
});

describe("obtenerSealer fuera del emulador", () => {
  it("falla cerrado: lanza 'falta KmsKeyWrapper' y no usa la KEK de prueba", async () => {
    modoPlataforma();
    const { obtenerSealer } = await cargar();
    expect(() => obtenerSealer()).toThrow(/falta KmsKeyWrapper/);
    expect(h.appAdmin).not.toHaveBeenCalled();
  });

  it("emuladores pedidos dentro de la plataforma: lanza el error de entorno inseguro", async () => {
    modoEmulador();
    vi.stubEnv("K_SERVICE", "web");
    const { obtenerSealer } = await cargar();
    expect(() => obtenerSealer()).toThrow(/insegura/);
    expect(h.appAdmin).not.toHaveBeenCalled();
  });
});

describe("peppers", () => {
  const LARGO_OK = "p".repeat(32);

  it("en emulador usan los peppers de demo (distintos entre sí)", async () => {
    modoEmulador();
    vi.stubEnv("KUADRAI_PEPPER_BLIND_INDEX", "x".repeat(64)); // se ignora en emulador
    const { pepperBlindIndex, pepperTokens } = await cargar();
    expect(pepperBlindIndex()).toBe(PEPPER_BLIND_INDEX_DEMO);
    expect(pepperTokens()).toBe(PEPPER_TOKENS_DEMO);
    expect(pepperBlindIndex()).not.toBe(pepperTokens());
  });

  it("en plataforma leen KUADRAI_PEPPER_* (32 bytes o más)", async () => {
    modoPlataforma();
    vi.stubEnv("KUADRAI_PEPPER_BLIND_INDEX", LARGO_OK);
    vi.stubEnv("KUADRAI_PEPPER_TOKENS", "t".repeat(48));
    const { pepperBlindIndex, pepperTokens } = await cargar();
    expect(pepperBlindIndex()).toBe(LARGO_OK);
    expect(pepperTokens()).toBe("t".repeat(48));
  });

  it("en plataforma, si faltan, lanzan error con el nombre de la variable", async () => {
    modoPlataforma();
    const { pepperBlindIndex, pepperTokens } = await cargar();
    expect(() => pepperBlindIndex()).toThrow("KUADRAI_PEPPER_BLIND_INDEX no configurado");
    expect(() => pepperTokens()).toThrow("KUADRAI_PEPPER_TOKENS no configurado");
  });

  it("en plataforma, vacíos o de menos de 32 bytes lanzan error", async () => {
    modoPlataforma();
    vi.stubEnv("KUADRAI_PEPPER_BLIND_INDEX", "p".repeat(31));
    vi.stubEnv("KUADRAI_PEPPER_TOKENS", "");
    const { pepperBlindIndex, pepperTokens } = await cargar();
    expect(() => pepperBlindIndex()).toThrow(/no configurado/);
    expect(() => pepperTokens()).toThrow(/no configurado/);
  });

  it("en plataforma, el valor de demo se rechaza aunque tenga el largo", async () => {
    modoPlataforma();
    vi.stubEnv("KUADRAI_PEPPER_BLIND_INDEX", PEPPER_BLIND_INDEX_DEMO);
    vi.stubEnv("KUADRAI_PEPPER_TOKENS", PEPPER_TOKENS_DEMO);
    const { pepperBlindIndex, pepperTokens } = await cargar();
    expect(() => pepperBlindIndex()).toThrow(/valor de demo/);
    expect(() => pepperTokens()).toThrow(/valor de demo/);
  });

  it("el largo se mide en bytes, no en caracteres", async () => {
    modoPlataforma();
    // 16 caracteres de 2 bytes en UTF-8 = 32 bytes: se acepta.
    vi.stubEnv("KUADRAI_PEPPER_BLIND_INDEX", "ñ".repeat(16));
    // 15 caracteres de 2 bytes = 30 bytes: se rechaza.
    vi.stubEnv("KUADRAI_PEPPER_TOKENS", "ñ".repeat(15));
    const { pepperBlindIndex, pepperTokens } = await cargar();
    expect(pepperBlindIndex()).toBe("ñ".repeat(16));
    expect(() => pepperTokens()).toThrow(/no configurado/);
  });
});
