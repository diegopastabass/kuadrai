import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import { aadPara, blindIndexRut, crearSealer, EnvKeyWrapper, hmacHex, VERSION_KEK_ENV } from "@kuadrai/crypto";
import { kekDePrueba } from "@kuadrai/crypto/testing";
import type { SealedBox } from "@kuadrai/shared";
import { derivarClaveMandato, verificarFirmaMandato } from "../../agents/src/pagos/firma-mandato";
import { cargarSeedRemoto, ConflictoSeedRemotoError } from "./cargar";
import { CLAVE_DEMO_EMULADOR, DOMINIO_DEMO, PEPPER_BLIND_INDEX_DEMO, PEPPER_TOKENS_DEMO } from "./credenciales-demo";
import { generarSeed, indiceRut, UIDS } from "./generar";
import { crearSealerRemoto, validarEntornoRemoto } from "./guard-remoto";
import type { Seed } from "./tipos";

// Valores aleatorios por corrida: nunca un secreto real en el repo.
const KEK = randomBytes(32).toString("base64");
const PEPPER_BI = randomBytes(32).toString("base64");
const PEPPER_TK = randomBytes(32).toString("base64");
const PASSWORD = "demo-" + randomBytes(9).toString("base64url");

const ENV_OK = {
  KUADRAI_KEK_B64: KEK,
  KUADRAI_PEPPER_BLIND_INDEX: PEPPER_BI,
  KUADRAI_PEPPER_TOKENS: PEPPER_TK,
  KUADRAI_DEMO_PASSWORD: PASSWORD,
};
const ARGS_OK = ["--proyecto", "kuadrai", "--confirmo-proyecto-real", "kuadrai"];

const AHORA = Date.UTC(2026, 11, 5, 15, 0, 0);

function errores(argv: readonly string[], env: Record<string, string | undefined>): string[] {
  const r = validarEntornoRemoto(argv, env);
  expect(r.ok).toBe(false);
  return r.ok ? [] : r.errores;
}

/** Ningún mensaje de error filtra un secreto ni la contraseña. */
function sinSecretos(errs: string[], ...valores: string[]): void {
  const texto = errs.join("\n");
  for (const v of valores) expect(texto).not.toContain(v);
}

describe("validarEntornoRemoto: acepta", () => {
  it("configuración completa con --flag valor", () => {
    const r = validarEntornoRemoto(ARGS_OK, ENV_OK);
    expect(r).toEqual({
      ok: true,
      config: { projectId: "kuadrai", simular: false, peppers: { blindIndex: PEPPER_BI, tokens: PEPPER_TK }, password: PASSWORD },
    });
  });

  it("--flag=valor, el separador -- y --simular", () => {
    const r = validarEntornoRemoto(["--", "--proyecto=kuadrai", "--confirmo-proyecto-real=kuadrai", "--simular"], ENV_OK);
    expect(r.ok && r.config.simular).toBe(true);
  });

  it("GCLOUD_PROJECT igual al proyecto", () => {
    expect(validarEntornoRemoto(ARGS_OK, { ...ENV_OK, GCLOUD_PROJECT: "kuadrai" }).ok).toBe(true);
  });
});

describe("validarEntornoRemoto: rechaza", () => {
  it("sin --proyecto", () => {
    expect(errores(["--confirmo-proyecto-real", "kuadrai"], ENV_OK).join(" ")).toMatch(/Falta --proyecto/);
  });

  it("sin --confirmo-proyecto-real", () => {
    expect(errores(["--proyecto", "kuadrai"], ENV_OK).join(" ")).toMatch(/Falta --confirmo-proyecto-real/);
  });

  it("--proyecto sin valor", () => {
    expect(errores(["--proyecto", "--confirmo-proyecto-real", "kuadrai"], ENV_OK).join(" ")).toMatch(/Falta el valor de --proyecto/);
  });

  it("proyectos distintos", () => {
    expect(errores(["--proyecto", "kuadrai", "--confirmo-proyecto-real", "kuadrai-otro"], ENV_OK).join(" ")).toMatch(/no coinciden/);
  });

  it("proyecto demo-* (para eso está el seed normal)", () => {
    expect(errores(["--proyecto", "demo-kuadrai", "--confirmo-proyecto-real", "demo-kuadrai"], ENV_OK).join(" ")).toMatch(/demo-/);
  });

  it("id de proyecto con formato inválido", () => {
    expect(errores(["--proyecto", "Kuadrai!", "--confirmo-proyecto-real", "Kuadrai!"], ENV_OK).join(" ")).toMatch(/formato/);
  });

  it("argumento desconocido o repetido", () => {
    expect(errores([...ARGS_OK, "--forzar"], ENV_OK).join(" ")).toMatch(/desconocido/);
    expect(errores([...ARGS_OK, "--proyecto", "kuadrai"], ENV_OK).join(" ")).toMatch(/más de una vez/);
  });

  it("GCLOUD_PROJECT o GOOGLE_CLOUD_PROJECT apuntando a otro proyecto", () => {
    expect(errores(ARGS_OK, { ...ENV_OK, GCLOUD_PROJECT: "otro-proyecto" }).join(" ")).toMatch(/GCLOUD_PROJECT/);
    expect(errores(ARGS_OK, { ...ENV_OK, GOOGLE_CLOUD_PROJECT: "otro-proyecto" }).join(" ")).toMatch(/GOOGLE_CLOUD_PROJECT/);
  });

  it.each(["FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST"])("con %s definida", (v) => {
    expect(errores(ARGS_OK, { ...ENV_OK, [v]: "127.0.0.1:8080" }).join(" ")).toContain(v);
  });

  it("sin KEK", () => {
    expect(errores(ARGS_OK, { ...ENV_OK, KUADRAI_KEK_B64: undefined }).join(" ")).toMatch(/KUADRAI_KEK_B64 inválida: ausente/);
  });

  it("KEK con largo o formato inválido", () => {
    const corta = randomBytes(16).toString("base64");
    const errs = errores(ARGS_OK, { ...ENV_OK, KUADRAI_KEK_B64: corta });
    expect(errs.join(" ")).toMatch(/largo/);
    sinSecretos(errs, corta);
    expect(errores(ARGS_OK, { ...ENV_OK, KUADRAI_KEK_B64: "no es base64!" }).join(" ")).toMatch(/formato/);
  });

  it("la KEK de prueba de los emuladores", () => {
    const demo = Buffer.from(kekDePrueba()).toString("base64");
    const errs = errores(ARGS_OK, { ...ENV_OK, KUADRAI_KEK_B64: demo });
    expect(errs.join(" ")).toMatch(/demo/);
    sinSecretos(errs, demo);
  });

  it.each(["KUADRAI_PEPPER_BLIND_INDEX", "KUADRAI_PEPPER_TOKENS"])("sin %s", (v) => {
    expect(errores(ARGS_OK, { ...ENV_OK, [v]: undefined }).join(" ")).toMatch(new RegExp(`Falta ${v}`));
  });

  it.each(["KUADRAI_PEPPER_BLIND_INDEX", "KUADRAI_PEPPER_TOKENS"])("%s de menos de 32 bytes", (v) => {
    const corto = "x".repeat(31);
    const errs = errores(ARGS_OK, { ...ENV_OK, [v]: corto });
    expect(errs.join(" ")).toMatch(new RegExp(`${v} es muy corto`));
    sinSecretos(errs, corto);
  });

  it("peppers de demo (directos o cruzados)", () => {
    expect(errores(ARGS_OK, { ...ENV_OK, KUADRAI_PEPPER_BLIND_INDEX: PEPPER_BLIND_INDEX_DEMO }).join(" ")).toMatch(/pepper de demo/);
    expect(errores(ARGS_OK, { ...ENV_OK, KUADRAI_PEPPER_TOKENS: PEPPER_TOKENS_DEMO }).join(" ")).toMatch(/pepper de demo/);
    expect(errores(ARGS_OK, { ...ENV_OK, KUADRAI_PEPPER_BLIND_INDEX: PEPPER_TOKENS_DEMO }).join(" ")).toMatch(/valor de demo/);
  });

  it("peppers iguales entre sí", () => {
    expect(errores(ARGS_OK, { ...ENV_OK, KUADRAI_PEPPER_TOKENS: PEPPER_BI }).join(" ")).toMatch(/son iguales/);
  });

  it("sin KUADRAI_DEMO_PASSWORD", () => {
    expect(errores(ARGS_OK, { ...ENV_OK, KUADRAI_DEMO_PASSWORD: undefined }).join(" ")).toMatch(/Falta KUADRAI_DEMO_PASSWORD/);
  });

  it("contraseña de menos de 12 caracteres", () => {
    const corta = "corta-123";
    const errs = errores(ARGS_OK, { ...ENV_OK, KUADRAI_DEMO_PASSWORD: corta });
    expect(errs.join(" ")).toMatch(/muy corta/);
    sinSecretos(errs, corta);
  });

  it("la contraseña pública del emulador", () => {
    const errs = errores(ARGS_OK, { ...ENV_OK, KUADRAI_DEMO_PASSWORD: CLAVE_DEMO_EMULADOR });
    expect(errs.join(" ")).toMatch(/contraseña pública del emulador/);
    sinSecretos(errs, CLAVE_DEMO_EMULADOR);
  });

  it("ningún mensaje incluye valores aunque fallen varias cosas a la vez", () => {
    const env = { KUADRAI_KEK_B64: "abc", KUADRAI_PEPPER_BLIND_INDEX: "pepper-corto", KUADRAI_PEPPER_TOKENS: "otro-corto", KUADRAI_DEMO_PASSWORD: "clave" };
    const errs = errores(["--proyecto", "kuadrai", "--confirmo-proyecto-real", "otro-id"], env);
    expect(errs.length).toBeGreaterThanOrEqual(5);
    sinSecretos(errs, "pepper-corto", "otro-corto", "clave", "abc");
  });
});

const esBox = (v: unknown): v is SealedBox =>
  typeof v === "object" && v !== null && (v as { v?: unknown }).v === 1 && typeof (v as { ct?: unknown }).ct === "string";

describe("seed remoto: sellado con EnvKeyWrapper y peppers inyectados", () => {
  it("cada box es env:v1 y abre con un sealer de plataforma con la misma KEK; los índices usan el pepper real", async () => {
    const seed = await generarSeed({ sealer: crearSealerRemoto(ENV_OK), ahora: AHORA, peppers: { blindIndex: PEPPER_BI, tokens: PEPPER_TK } });
    // Sealer como el de la app en la plataforma (apps/web/src/lib/crypto/sealer.ts).
    const plataforma = crearSealer(new EnvKeyWrapper({ KUADRAI_KEK_B64: KEK }));
    const otraKek = crearSealer(new EnvKeyWrapper({ KUADRAI_KEK_B64: randomBytes(32).toString("base64") }));
    let abiertos = 0;
    for (const d of seed.documentos) {
      const aad = aadPara(d.ownerUid, `${d.coleccion}/${d.id}`);
      for (const [campo, valor] of Object.entries(d.data)) {
        if (!esBox(valor)) continue;
        expect(valor.kmsKeyVersion).toBe(VERSION_KEK_ENV);
        const plano = await plataforma.open(valor, aad);
        abiertos++;
        if (abiertos <= 3) await expect(otraKek.open(valor, aad)).rejects.toThrow();
        const indice = d.data[campo.replace(/Sealed$/, "Index")];
        if (campo === "rutSealed" && indice !== undefined) {
          expect(indice).toBe(blindIndexRut(plano, PEPPER_BI));
          expect(indice).not.toBe(indiceRut(plano)); // no es el pepper de demo
        }
      }
    }
    expect(VERSION_KEK_ENV).toBe("env:v1");
    expect(abiertos).toBeGreaterThan(30);
  });

  it("tokens de confirmación y firma del mandato usan el pepper de tokens inyectado", async () => {
    const seed = await generarSeed({ sealer: crearSealerRemoto(ENV_OK), ahora: AHORA, peppers: { blindIndex: PEPPER_BI, tokens: PEPPER_TK } });
    const conf = seed.documentos.find((d) => d.coleccion === "confirmations")!;
    expect(conf.data.tokenHash).toBe(hmacHex(PEPPER_TK, `token-demo:${conf.id}`));
    expect(conf.data.tokenHash).not.toBe(hmacHex(PEPPER_TOKENS_DEMO, `token-demo:${conf.id}`));

    const mdt = seed.documentos.find((d) => d.coleccion === "mandates" && d.id === "mdt-rodrigo-diego")!;
    const { firma, ...contenido } = mdt.data as { firma: string } & Record<string, unknown>;
    const ok = (pepper: string) =>
      verificarFirmaMandato(derivarClaveMandato(pepper), firma, UIDS.rodrigo, contenido as unknown as Parameters<typeof verificarFirmaMandato>[3]).ok;
    expect(ok(PEPPER_TK)).toBe(true);
    expect(ok(PEPPER_TOKENS_DEMO)).toBe(false);
  });

  it("los mismos ids que el seed de emuladores salvo los derivados del blind index", async () => {
    const sealer = crearSealerRemoto(ENV_OK);
    const remoto = await generarSeed({ sealer, ahora: AHORA, peppers: { blindIndex: PEPPER_BI, tokens: PEPPER_TK } });
    const demo = await generarSeed({ sealer, ahora: AHORA });
    expect(remoto.documentos.length).toBe(demo.documentos.length);
    const distintos = remoto.documentos.filter((d, i) => d.id !== demo.documentos[i]!.id).map((d) => d.coleccion);
    expect(new Set(distintos)).toEqual(new Set(["payoutAccounts", "payoutAccountIndex", "waVinculos"]));
  });
});

// ---------------------------------------------------------------------------- Fakes de Admin SDK

interface UsuarioFake {
  uid: string;
  email: string;
  password?: string;
  customClaims?: Record<string, unknown>;
}

function noEncontrado(): Error {
  return Object.assign(new Error("no existe"), { code: "auth/user-not-found" });
}

function crearDestino(usuarios: UsuarioFake[] = [], docs: Record<string, Record<string, unknown>> = {}) {
  const porUid = new Map(usuarios.map((u) => [u.uid, { ...u }]));
  const store = new Map(Object.entries(docs));
  let escrituras = 0;
  const auth = {
    async getUser(uid: string) {
      const u = porUid.get(uid);
      if (!u) throw noEncontrado();
      return u;
    },
    async getUserByEmail(email: string) {
      const u = [...porUid.values()].find((x) => x.email === email);
      if (!u) throw noEncontrado();
      return u;
    },
    async createUser(d: UsuarioFake) {
      escrituras++;
      porUid.set(d.uid, { ...d });
    },
    async updateUser(uid: string, d: Partial<UsuarioFake>) {
      escrituras++;
      porUid.set(uid, { ...porUid.get(uid)!, ...d });
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
      escrituras++;
      porUid.get(uid)!.customClaims = claims;
    },
  };
  const ref = (ruta: string) => ({ ruta });
  const firestore = {
    collection: (c: string) => ({ doc: (id: string) => ref(`${c}/${id}`) }),
    async getAll(...refs: Array<{ ruta: string }>) {
      return refs.map((r) => ({ exists: store.has(r.ruta), data: () => store.get(r.ruta) }));
    },
    batch() {
      const ops: Array<[string, Record<string, unknown>]> = [];
      return {
        set: (r: { ruta: string }, data: Record<string, unknown>) => void ops.push([r.ruta, data]),
        async commit() {
          for (const [ruta, data] of ops) {
            escrituras++;
            store.set(ruta, data);
          }
        },
      };
    },
  };
  return {
    destino: { auth: auth as unknown as Auth, firestore: firestore as unknown as Firestore },
    porUid,
    store,
    escrituras: () => escrituras,
  };
}

describe("cargarSeedRemoto", () => {
  let seedCache: Seed | undefined;
  const seed = async () =>
    (seedCache ??= await generarSeed({ sealer: crearSealerRemoto(ENV_OK), ahora: AHORA, peppers: { blindIndex: PEPPER_BI, tokens: PEPPER_TK } }));

  it("--simular cuenta y no escribe nada", async () => {
    const s = await seed();
    const f = crearDestino();
    const r = await cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: true });
    expect(r.simulado).toBe(true);
    expect(r.usuarios).toEqual({ creados: s.usuarios.length, actualizados: 0 });
    expect(r.documentos.nuevos).toBe(s.documentos.length);
    expect(f.escrituras()).toBe(0);
  });

  it("crea usuarios con la contraseña inyectada y el claim demo: true; segunda corrida es idempotente", async () => {
    const s = await seed();
    const f = crearDestino();
    await cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: false });
    for (const u of s.usuarios) {
      const creado = f.porUid.get(u.uid)!;
      expect(creado.email.endsWith(`@${DOMINIO_DEMO}`)).toBe(true);
      expect(creado.password).toBe(PASSWORD);
      expect(creado.customClaims).toEqual({ roles: u.roles, demo: true });
    }
    expect(f.store.size).toBe(s.documentos.length);

    const r2 = await cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: true });
    expect(r2.usuarios).toEqual({ creados: 0, actualizados: s.usuarios.length });
    expect(r2.documentos).toMatchObject({ nuevos: 0, sobrescritos: s.documentos.length });
    await expect(cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: false })).resolves.toBeTruthy();
  });

  it("aborta sin escribir si el uid del seed existe en Auth sin la marca demo", async () => {
    const s = await seed();
    const f = crearDestino([{ uid: UIDS.camila, email: `camila@${DOMINIO_DEMO}`, customClaims: { roles: ["pyme"] } }]);
    const err = await cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: false }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictoSeedRemotoError);
    expect((err as ConflictoSeedRemotoError).conflictos.join(" ")).toMatch(/seed-camila: ya existe en Auth sin la marca demo/);
    expect(f.escrituras()).toBe(0);
  });

  it("aborta si el email de demo lo usa otra cuenta (otro uid)", async () => {
    const s = await seed();
    const f = crearDestino([{ uid: "uid-real-123", email: `diego@${DOMINIO_DEMO}`, customClaims: { demo: true } }]);
    await expect(cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: true })).rejects.toThrow(ConflictoSeedRemotoError);
    expect(f.escrituras()).toBe(0);
  });

  it("aborta si un documento del seed existe con otro dueño (también en --simular)", async () => {
    const s = await seed();
    const d = s.documentos.find((x) => x.coleccion === "charges")!;
    const f = crearDestino([], { [`${d.coleccion}/${d.id}`]: { ownerUid: "uid-real-123" } });
    const err = await cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictoSeedRemotoError);
    expect((err as ConflictoSeedRemotoError).conflictos).toEqual([`${d.coleccion}/${d.id}: ya existe con otro dueño`]);
    // El mensaje no incluye el uid ajeno.
    expect((err as Error).message).not.toContain("uid-real-123");
    expect(f.escrituras()).toBe(0);
  });

  it("aborta si users/{uid} existe con otro uid o sin dueño", async () => {
    const s = await seed();
    const f = crearDestino([], { [`users/${UIDS.paula}`]: { nombreVisible: "x" } });
    await expect(cargarSeedRemoto(s, f.destino, { password: PASSWORD, simular: false })).rejects.toThrow(ConflictoSeedRemotoError);
    expect(f.escrituras()).toBe(0);
  });

  it("aborta si el seed trae un usuario fuera del dominio de demo", async () => {
    const s = await seed();
    const raro: Seed = { ...s, usuarios: [{ ...s.usuarios[0]!, email: "camila@example.com" }, ...s.usuarios.slice(1)] };
    await expect(cargarSeedRemoto(raro, crearDestino().destino, { password: PASSWORD, simular: true })).rejects.toThrow(ConflictoSeedRemotoError);
  });
});
