import { describe, expect, it } from "vitest";
import { EntradaDecisionSchema, EntradaEnviarSchema } from "./esquemas";
import { estadoLink, planificarDecision, registrosVigentes } from "./reglas";
import { claveLimiteIp, claveLimiteToken, esTokenBienFormado, generarToken, hashToken, tokenCalza } from "./token";

const PEPPER = "pepper-de-prueba-con-mas-de-32-bytes-xxxxxxxx";

describe("token", () => {
  it("32 bytes aleatorios en base64url, distintos cada vez", () => {
    const a = generarToken();
    const b = generarToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
    expect(a).not.toBe(b);
    expect(esTokenBienFormado(a)).toBe(true);
  });

  it("rechaza formas inválidas", () => {
    for (const t of ["", "corto", `${"a".repeat(43)}=`, `${"a".repeat(42)}/`, "a".repeat(44), 42, null]) expect(esTokenBienFormado(t)).toBe(false);
  });

  it("guarda un HMAC hex de 64 que no contiene el token y calza solo con el mismo token y pepper", () => {
    const t = generarToken();
    const h = hashToken(t, PEPPER);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(t);
    expect(tokenCalza(t, h, PEPPER)).toBe(true);
    const alterado = `${t.slice(0, -1)}${t.endsWith("A") ? "B" : "A"}`;
    expect(tokenCalza(alterado, h, PEPPER)).toBe(false);
    expect(tokenCalza(t, h, `${PEPPER}-otro`)).toBe(false);
  });

  it("las claves de límite no revelan el hash de búsqueda ni la IP", () => {
    const t = generarToken();
    expect(hashToken(t, PEPPER).startsWith(claveLimiteToken(t, PEPPER))).toBe(false);
    expect(claveLimiteIp("203.0.113.7", PEPPER)).toMatch(/^[0-9a-f]{40}$/);
    expect(claveLimiteIp("203.0.113.7", PEPPER)).not.toContain("203");
  });
});

describe("estadoLink", () => {
  const base = { decision: "pendiente" as const, expiraEn: 1000 };
  it("vigente, usado y expirado", () => {
    expect(estadoLink(base, 999)).toBe("vigente");
    expect(estadoLink(base, 1000)).toBe("expirado");
    expect(estadoLink({ ...base, usadoEn: 10 }, 500)).toBe("usado");
    expect(estadoLink({ ...base, decision: "confirmado" }, 500)).toBe("usado");
  });
});

describe("registrosVigentes y planificarDecision", () => {
  const conf = { id: "conf-1", ownerUid: "u-1", agreementId: "agr-1", entryIds: ["s1", "s2", "s3", "s4"] };
  const r = (id: string, extra: Partial<{ ownerUid: string; agreementId: string; estado: "registrado" | "enviado" | "confirmado" | "objetado"; confirmationId: string }> = {}) => ({
    id,
    ownerUid: "u-1",
    agreementId: "agr-1",
    estado: "enviado" as const,
    confirmationId: "conf-1",
    ...extra,
  });

  it("deja fuera lo ajeno, lo reenviado con otro link y lo ya decidido", () => {
    const vig = registrosVigentes(conf, [r("s1"), r("s2", { confirmationId: "conf-2" }), r("s3", { estado: "confirmado" }), r("s4", { ownerUid: "u-2" }), r("s5")]);
    expect(vig.map((x) => x.id)).toEqual(["s1"]);
  });

  it("confirmar todo, una parte u objetar todo", () => {
    const vig = [r("s1"), r("s2"), r("s3")];
    expect(planificarDecision(vig, { tipo: "confirmar", entryIds: ["s1", "s2", "s3"] })).toEqual({ ok: true, decision: "confirmado", confirmados: ["s1", "s2", "s3"], objetados: [] });
    expect(planificarDecision(vig, { tipo: "confirmar", entryIds: ["s3", "s1"] })).toEqual({ ok: true, decision: "confirmado", confirmados: ["s1", "s3"], objetados: ["s2"] });
    expect(planificarDecision(vig, { tipo: "objetar" })).toEqual({ ok: true, decision: "objetado", confirmados: [], objetados: ["s1", "s2", "s3"] });
  });

  it("no confirma ids que no están vigentes en el link", () => {
    expect(planificarDecision([r("s1")], { tipo: "confirmar", entryIds: ["s1", "s9"] })).toMatchObject({ ok: false, codigo: "registro_ajeno" });
    expect(planificarDecision([], { tipo: "objetar" })).toMatchObject({ ok: false, codigo: "sin_registros" });
  });
});

describe("esquemas", () => {
  it("objetar exige comentario y lo limita a 1000 caracteres", () => {
    expect(EntradaDecisionSchema.safeParse({ tipo: "objetar", comentario: "   " }).success).toBe(false);
    expect(EntradaDecisionSchema.safeParse({ tipo: "objetar", comentario: "x".repeat(1001) }).success).toBe(false);
    expect(EntradaDecisionSchema.safeParse({ tipo: "objetar", comentario: "El 3 no fui.\nRevisar." }).success).toBe(true);
  });

  it("rechaza caracteres de control y bidi en el comentario", () => {
    expect(EntradaDecisionSchema.safeParse({ tipo: "objetar", comentario: "hola‮odnum" }).success).toBe(false);
    expect(EntradaDecisionSchema.safeParse({ tipo: "objetar", comentario: "hola\u0007" }).success).toBe(false);
    expect(EntradaDecisionSchema.safeParse({ tipo: "confirmar", entryIds: ["s1"], comentario: "ok⁦x" }).success).toBe(false);
  });

  it("confirmar exige ids únicos y sin campos extra", () => {
    expect(EntradaDecisionSchema.safeParse({ tipo: "confirmar", entryIds: [] }).success).toBe(false);
    expect(EntradaDecisionSchema.safeParse({ tipo: "confirmar", entryIds: ["s1", "s1"] }).success).toBe(false);
    expect(EntradaDecisionSchema.safeParse({ tipo: "confirmar", entryIds: ["s1"], usadoEn: 1 }).success).toBe(false);
    expect(EntradaEnviarSchema.safeParse({ agreementId: "agr/1", entryIds: ["s1"] }).success).toBe(false);
  });
});
