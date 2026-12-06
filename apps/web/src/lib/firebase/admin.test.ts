import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Admin SDK con `firebase-admin/*` mockeado: nunca se inicializa un SDK real
 * ni se abre conexión alguna. `getApps` refleja las apps creadas por
 * `initializeApp` para poder probar el singleton.
 */
const h = vi.hoisted(() => {
  const apps: { name: string; options: unknown }[] = [];
  return {
    apps,
    initializeApp: vi.fn((options?: unknown) => {
      const app = { name: "[DEFAULT]", options };
      apps.push(app);
      return app;
    }),
    getApps: vi.fn(() => apps),
    getApp: vi.fn(() => apps[0]),
    getAuth: vi.fn((app: unknown) => ({ tipo: "auth", app })),
    getFirestore: vi.fn((app: unknown) => ({ tipo: "firestore", app })),
  };
});

vi.mock("firebase-admin/app", () => ({ initializeApp: h.initializeApp, getApps: h.getApps, getApp: h.getApp }));
vi.mock("firebase-admin/auth", () => ({ getAuth: h.getAuth }));
vi.mock("firebase-admin/firestore", () => ({ getFirestore: h.getFirestore }));

const { appAdmin, authAdmin, firestoreAdmin } = await import("./admin");

const VARIABLES = [
  "NEXT_PUBLIC_USE_EMULATORS",
  "FIREBASE_AUTH_EMULATOR_HOST",
  "FIRESTORE_EMULATOR_HOST",
  "K_SERVICE",
  "FIREBASE_APP_HOSTING",
  "GCLOUD_PROJECT",
  "FIREBASE_CONFIG",
];

function entornoLimpio() {
  for (const v of VARIABLES) vi.stubEnv(v, undefined);
  vi.stubEnv("NODE_ENV", "test");
}

beforeEach(() => {
  h.apps.length = 0;
  vi.clearAllMocks();
  entornoLimpio();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("appAdmin en modo emulador", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "true");
  });

  it("fija los hosts del emulador e inicializa el proyecto demo sin credenciales", () => {
    const app = appAdmin();
    expect(process.env.FIREBASE_AUTH_EMULATOR_HOST).toBe("127.0.0.1:9099");
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:8080");
    expect(h.initializeApp).toHaveBeenCalledExactlyOnceWith({ projectId: "demo-kuadrai" });
    expect(app).toBe(h.apps[0]);
  });

  it("respeta hosts del emulador ya definidos", () => {
    vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "localhost:19099");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "localhost:18080");
    appAdmin();
    expect(process.env.FIREBASE_AUTH_EMULATOR_HOST).toBe("localhost:19099");
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("localhost:18080");
  });

  it("es singleton: llamadas repetidas reutilizan la misma app", () => {
    const a = appAdmin();
    const b = appAdmin();
    const auth = authAdmin();
    const db = firestoreAdmin();
    expect(b).toBe(a);
    expect(h.initializeApp).toHaveBeenCalledTimes(1);
    expect(h.getAuth).toHaveBeenCalledWith(a);
    expect(h.getFirestore).toHaveBeenCalledWith(a);
    expect(auth).toMatchObject({ tipo: "auth", app: a });
    expect(db).toMatchObject({ tipo: "firestore", app: a });
  });

  it("emuladores dentro de la plataforma: lanza y no inicializa nada", () => {
    vi.stubEnv("K_SERVICE", "web");
    expect(() => appAdmin()).toThrow(/insegura/);
    expect(h.initializeApp).not.toHaveBeenCalled();
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBeUndefined();
  });

  it("emuladores con un proyecto que no es demo-*: lanza y no inicializa nada", () => {
    vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
    expect(() => appAdmin()).toThrow(/demo-/);
    expect(h.initializeApp).not.toHaveBeenCalled();
  });
});

describe("appAdmin en plataforma", () => {
  it("no fija hosts de emulador e inicializa con ADC (sin argumentos)", () => {
    vi.stubEnv("K_SERVICE", "web");
    vi.stubEnv("NODE_ENV", "production");
    appAdmin();
    expect(h.initializeApp).toHaveBeenCalledExactlyOnceWith();
    expect(process.env.FIREBASE_AUTH_EMULATOR_HOST).toBeUndefined();
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBeUndefined();
  });

  it("también es singleton", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(authAdmin().app).toBe((firestoreAdmin() as unknown as { app: unknown }).app);
    expect(h.initializeApp).toHaveBeenCalledTimes(1);
  });

  it("si ya hay una app inicializada la reutiliza sin evaluar el entorno", () => {
    const existente = { name: "[DEFAULT]", options: { projectId: "previa" } };
    h.apps.push(existente);
    vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "true");
    vi.stubEnv("K_SERVICE", "web"); // combinación insegura, pero no se reevalúa
    expect(appAdmin()).toBe(existente);
    expect(h.initializeApp).not.toHaveBeenCalled();
  });
});
