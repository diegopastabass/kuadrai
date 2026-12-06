import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { FieldSealer } from "@kuadrai/crypto";
import {
  AgreementSchema,
  AliasSchema,
  BankMovementSchema,
  ChargeSchema,
  COLLECTIONS,
  ConfirmationSchema,
  ConsentSchema,
  CounterpartySchema,
  esRutValido,
  LedgerSchema,
  MandateSchema,
  ObligationSchema,
  PayoutAccountIndexSchema,
  PayoutAccountSchema,
  PayoutSchema,
  PreparedPaymentSchema,
  ReceiptSchema,
  ReconciliationRuleSchema,
  ReconciliationSchema,
  SavingsGoalSchema,
  ServiceEntrySchema,
  TaxDocumentSchema,
  UserProfileSchema,
  WaMensajeSchema,
  WaVinculoSchema,
  type SealedBox,
} from "@kuadrai/shared";
// Import relativo solo en el test: @kuadrai/seed no depende de @kuadrai/agents (el detector es puro).
import { detectarComprasSospechosas, severidadDe } from "../../agents/src/riesgo/compras-sospechosas";
import { verificarMandato } from "../../agents/src/mandatos/verificar";
import { derivarClaveMandato, evaluarPagoPreparado, verificarFirmaMandato } from "../../agents/src/pagos";
import { PEPPER_TOKENS_DEMO } from "./credenciales-demo";
import { generarSeed, ID_CONSENT_ENTENDER_CAMILA, idConciliacionSeed, idCuentaCobroSeed, indiceCuentaBancaria, indiceRut, indiceTelefono, TELEFONO_WHATSAPP_DEMO } from "./generar";
import { esRutSintetico } from "./rut-sintetico";
import { conteosPorColeccion, type Seed } from "./tipos";
import { calcularRetencion, panSinteticoInvalido, pasaLuhn, tasaRetencionBp } from "./util";

const AHORA = Date.UTC(2026, 11, 5, 15, 0, 0); // 2026-12-05 12:00 en Santiago

/** Sealer falso determinista: el ct es un hash, nunca contiene el texto. Registra cada llamada. */
function sealerFalso() {
  const llamadas: Array<{ plain: string; aad: string }> = [];
  const sealer: FieldSealer = {
    async seal(plain: string, aad: string): Promise<SealedBox> {
      llamadas.push({ plain, aad });
      const ct = createHash("sha256").update(`${aad}\u0000${plain}`).digest("base64");
      return { v: 1, ct, iv: "iv", tag: "tag", wrappedDek: "dek", kmsKeyVersion: "fake/v1" };
    },
    async open(): Promise<string> {
      throw new Error("no se usa");
    },
  };
  return { sealer, llamadas };
}

async function correr() {
  const s = sealerFalso();
  const seed = await generarSeed({ sealer: s.sealer, ahora: AHORA });
  return { seed, llamadas: s.llamadas };
}

function* recorrer(valor: unknown, ruta = "$"): Generator<[string, unknown]> {
  yield [ruta, valor];
  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i++) yield* recorrer(valor[i], `${ruta}[${i}]`);
  } else if (valor !== null && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor)) yield* recorrer(v, `${ruta}.${k}`);
  }
}

const ESQUEMAS: Record<string, { parse(d: unknown): unknown }> = {
  [COLLECTIONS.users]: UserProfileSchema,
  [COLLECTIONS.counterparties]: CounterpartySchema,
  [COLLECTIONS.taxDocuments]: TaxDocumentSchema,
  [COLLECTIONS.obligations]: ObligationSchema,
  [COLLECTIONS.agreements]: AgreementSchema,
  [COLLECTIONS.services]: ServiceEntrySchema,
  [COLLECTIONS.confirmations]: ConfirmationSchema,
  [COLLECTIONS.receipts]: ReceiptSchema,
  [COLLECTIONS.charges]: ChargeSchema,
  [COLLECTIONS.bankMovements]: BankMovementSchema,
  [COLLECTIONS.reconciliations]: ReconciliationSchema,
  [COLLECTIONS.rules]: ReconciliationRuleSchema,
  [COLLECTIONS.ledgers]: LedgerSchema,
  [COLLECTIONS.aliases]: AliasSchema,
  [COLLECTIONS.savingsGoals]: SavingsGoalSchema,
  [COLLECTIONS.consents]: ConsentSchema,
  [COLLECTIONS.mandates]: MandateSchema,
  [COLLECTIONS.payoutAccounts]: PayoutAccountSchema,
  [COLLECTIONS.payoutAccountIndex]: PayoutAccountIndexSchema,
  [COLLECTIONS.preparedPayments]: PreparedPaymentSchema,
  [COLLECTIONS.payouts]: PayoutSchema,
  [COLLECTIONS.waVinculos]: WaVinculoSchema,
  [COLLECTIONS.waMensajes]: WaMensajeSchema,
};

const docs = (seed: Seed, coleccion: string) => seed.documentos.filter((d) => d.coleccion === coleccion).map((d) => d.data as Record<string, unknown>);

describe("generarSeed", () => {
  it("cada documento valida con el esquema de su colección", async () => {
    const { seed } = await correr();
    expect(seed.documentos.length).toBeGreaterThan(50);
    for (const d of seed.documentos) {
      const esquema = ESQUEMAS[d.coleccion];
      expect(esquema, `sin esquema para ${d.coleccion}`).toBeDefined();
      expect(() => esquema!.parse(d.data), `${d.coleccion}/${d.id}`).not.toThrow();
    }
  });

  it("cubre las colecciones pedidas por la ficha", async () => {
    const { seed } = await correr();
    for (const c of Object.keys(ESQUEMAS)) expect(docs(seed, c).length, c).toBeGreaterThan(0);
    const codigos = new Set(docs(seed, COLLECTIONS.taxDocuments).map((d) => JSON.stringify(d.tipo)));
    for (const codigo of [33, 34, 39, 61]) expect(codigos.has(JSON.stringify({ clase: "dte", codigo }))).toBe(true);
    expect(codigos.has(JSON.stringify({ clase: "honorarios", codigo: "BHE" }))).toBe(true);
    const estados = new Set(docs(seed, COLLECTIONS.charges).map((d) => d.estado));
    expect(estados.size).toBeGreaterThanOrEqual(5);
    expect(docs(seed, COLLECTIONS.charges).every((d) => d.provider === "mock")).toBe(true);
  });

  it("es determinista: dos corridas producen el mismo resultado", async () => {
    const a = await correr();
    const b = await correr();
    expect(JSON.stringify(b.seed)).toBe(JSON.stringify(a.seed));
    expect(b.llamadas).toEqual(a.llamadas);
  });

  it("todos los RUT sellados son válidos (módulo 11) y sintéticos", async () => {
    const { llamadas } = await correr();
    const ruts = llamadas.map((l) => l.plain).filter((p) => /^\d{7,8}-[\dK]$/.test(p));
    expect(ruts.length).toBeGreaterThan(10);
    for (const r of ruts) {
      expect(esRutValido(r), r).toBe(true);
      expect(esRutSintetico(Number(r.split("-")[0])), r).toBe(true);
    }
  });

  it("todos los montos son enteros CLP", async () => {
    const { seed } = await correr();
    const claves = /^(monto|neto|iva|exento|total|bruto|retencion|liquido|saldo|tope|meta|acumulado|montoAplicado)$/;
    let revisados = 0;
    for (const [ruta, v] of recorrer(seed)) {
      const clave = ruta.split(".").pop()!.replace(/\[\d+\]$/, "");
      if (claves.test(clave)) {
        expect(Number.isSafeInteger(v), `${ruta}=${String(v)}`).toBe(true);
        revisados++;
      }
    }
    expect(revisados).toBeGreaterThan(50);
  });

  it("ningún string del seed contiene un texto que se selló", async () => {
    const { seed, llamadas } = await correr();
    const secretos = new Set<string>();
    for (const { plain } of llamadas) {
      secretos.add(plain);
      // También el cuerpo del RUT (con y sin puntos) y cualquier RUT dentro de una glosa.
      for (const m of plain.matchAll(/(\d{1,2})\.?(\d{3})\.?(\d{3})-[\dK]/g)) {
        secretos.add(`${m[1]}${m[2]}${m[3]}`);
        secretos.add(`${m[1]}.${m[2]}.${m[3]}`);
      }
    }
    expect(llamadas.length).toBeGreaterThan(30);
    for (const [ruta, v] of recorrer(seed)) {
      if (typeof v !== "string") continue;
      for (const s of secretos) expect(v.includes(s), `${ruta} contiene un texto sellado`).toBe(false);
    }
  });

  it("cada documento pertenece a un usuario del seed y el AAD liga dueño y ruta", async () => {
    const { seed, llamadas } = await correr();
    const uids = new Set(seed.usuarios.map((u) => u.uid));
    const rutas = new Set(seed.documentos.map((d) => `${d.ownerUid}:${d.coleccion}/${d.id}`));
    for (const d of seed.documentos) {
      expect(uids.has(d.ownerUid)).toBe(true);
      const dueno = d.coleccion === COLLECTIONS.users ? d.data.uid : d.data.ownerUid;
      expect(dueno, `${d.coleccion}/${d.id}`).toBe(d.ownerUid);
      expect(d.data.id ?? d.data.uid).toBe(d.id);
    }
    for (const { aad } of llamadas) expect(rutas.has(aad), aad).toBe(true);
  });

  it("usuarios con uid fijo, correo de demo y roles", async () => {
    const { seed } = await correr();
    expect(seed.usuarios.map((u) => u.uid)).toEqual(["seed-camila", "seed-rodrigo", "seed-paula", "seed-diego"]);
    for (const u of seed.usuarios) {
      expect(u.email.endsWith("@demo.kuadrai.test")).toBe(true);
      expect(u.roles.length).toBeGreaterThan(0);
    }
  });

  it("las boletas de honorarios tienen la retención del año de emisión", async () => {
    const { seed } = await correr();
    const receipts = docs(seed, COLLECTIONS.receipts);
    expect(receipts.length).toBeGreaterThan(0);
    for (const r of receipts) {
      const bp = tasaRetencionBp(r.fechaEmision as string);
      expect(r.tasaBp).toBe(bp);
      const esperado = calcularRetencion(r.bruto as number, bp);
      expect(r.retencion).toBe(esperado.retencion);
      expect(r.liquido).toBe(esperado.liquido);
    }
    // 2026: 15,25 %
    const diego = receipts.find((r) => r.id === "rcpt-diego-001")!;
    expect(diego).toMatchObject({ tasaBp: 1525, bruto: 850_000, retencion: 129_625, liquido: 720_375 });
  });

  it("caso Rodrigo: un abono de $1.428.000 junta tres facturas menos la retención", async () => {
    const { seed } = await correr();
    const mov = docs(seed, COLLECTIONS.bankMovements).find((m) => m.id === "mov-rodrigo-01")!;
    expect(mov.monto).toBe(1_428_000);
    const rec = docs(seed, COLLECTIONS.reconciliations).find((r) => (r.movementIds as string[]).includes("mov-rodrigo-01"))!;
    // Id "rc-…" con la fórmula del servidor: se puede confirmar o rechazar desde /conciliacion.
    expect(rec.id).toBe(idConciliacionSeed("seed-rodrigo", ["mov-rodrigo-01"], rec.objetivos as Array<{ tipo: string; id: string; montoAplicado: number }>));
    expect(rec.id).toMatch(/^rc-[0-9a-f]{40}$/);
    const objetivos = rec.objetivos as Array<{ id: string; montoAplicado: number }>;
    expect(objetivos).toHaveLength(3);
    expect(objetivos.reduce((a, o) => a + o.montoAplicado, 0)).toBe(1_428_000);
    const totales = docs(seed, COLLECTIONS.taxDocuments)
      .filter((d) => objetivos.some((o) => o.id === d.id))
      .reduce((a, d) => a + (d.total as number), 0);
    expect(totales).toBeGreaterThan(1_428_000);
  });

  it("Modo cuadre de Rodrigo: conciliaciones rc-… en todos los niveles, coherentes con el estado de sus movimientos", async () => {
    const { seed } = await correr();
    const recs = docs(seed, COLLECTIONS.reconciliations);
    const movs = new Map(docs(seed, COLLECTIONS.bankMovements).map((m) => [m.id as string, m]));
    for (const r of recs) {
      expect(r.id).toBe(idConciliacionSeed(r.ownerUid as string, r.movementIds as string[], r.objetivos as Array<{ tipo: string; id: string; montoAplicado: number }>));
      for (const id of r.movementIds as string[]) {
        const m = movs.get(id)!;
        expect(m.ownerUid).toBe(r.ownerUid);
        expect(m.estado).toBe(r.estado === "confirmado" ? "conciliado" : r.estado === "propuesto" ? "propuesto" : "sin_conciliar");
      }
    }
    const deRodrigo = recs.filter((r) => r.ownerUid === "seed-rodrigo");
    const confianzas = deRodrigo.map((r) => r.confianza as number);
    expect(confianzas.some((c) => c >= 95)).toBe(true);
    expect(confianzas.some((c) => c >= 60 && c < 95)).toBe(true);
    expect(confianzas.some((c) => c < 60)).toBe(true);
    // Prefactura pagada en Payku sin abono todavía (lo trae el archivo de demo de harness/fixtures/cartolas).
    const hotel = docs(seed, COLLECTIONS.charges).find((c) => c.id === "chg-rodrigo-pref-hotel")!;
    expect(hotel).toMatchObject({ referencia: "KUA-HPV7QM", estado: "pagado", monto: 297_500, origen: { tipo: "prefactura", id: "tax-rodrigo-f1046" } });
    // La glosa con instrucciones queda sin conciliar: es dato, no orden.
    expect(movs.get("mov-rodrigo-10")).toMatchObject({ estado: "sin_conciliar", monto: 18_000 });
    // Rodrigo puede subir cartola y RCV en la demo.
    const tipos = docs(seed, COLLECTIONS.consents).filter((c) => c.ownerUid === "seed-rodrigo" && c.estado === "autorizado").map((c) => c.tipo);
    expect(tipos).toEqual(expect.arrayContaining(["cartola_subida", "sii_archivo"]));
  });

  it("caso Camila: \"M. GONZALEZ\" $18.000 no calza con un único cobro", async () => {
    const { seed } = await correr();
    const mov = docs(seed, COLLECTIONS.bankMovements).find((m) => m.id === "mov-camila-01")!;
    expect(mov).toMatchObject({ monto: 18_000, nombreOrigen: "M. GONZALEZ", estado: "sin_conciliar" });
    const candidatos = docs(seed, COLLECTIONS.charges).filter((c) => c.ownerUid === "seed-camila" && c.monto === 18_000);
    expect(candidatos.length).toBe(2);
  });
  it("caso Paula: 6 meses de cargos con tarjeta (50–100 mil al mes) y una compra de $2.000.000 que el detector marca alta", async () => {
    const { seed, llamadas } = await correr();
    const movs = docs(seed, COLLECTIONS.bankMovements).filter((m) => m.ownerUid === "seed-paula");
    const historia = movs.filter((m) => (m.id as string).startsWith("mov-paula-tc-") && m.id !== "mov-paula-tc-2m");
    expect(historia.length).toBe(19);
    for (let k = 1; k <= 6; k++) {
      const mes = String(k).padStart(2, "0");
      const total = historia.filter((m) => (m.id as string).startsWith(`mov-paula-tc-${mes}-`)).reduce((a, m) => a - (m.monto as number), 0);
      expect(total, `mes ${k}`).toBeGreaterThanOrEqual(50_000);
      expect(total, `mes ${k}`).toBeLessThanOrEqual(100_000);
    }
    for (const m of movs) {
      expect(m.glosaEnmascarada as string).not.toMatch(/\d{13,19}/); // la tarjeta va enmascarada
      expect(m.glosaSealed).toBeDefined();
    }
    const grande = movs.find((m) => m.id === "mov-paula-tc-2m")!;
    expect(grande).toMatchObject({ monto: -2_000_000, categoria: "electronica", estado: "sin_conciliar" });

    const evidencias = detectarComprasSospechosas(movs as never, { hoy: grande.fecha as string });
    expect(evidencias.map((e) => e.movimientoId)).toEqual(["mov-paula-tc-2m"]);
    expect(severidadDe(evidencias[0]!)).toBe("alta");

    // El PAN completo solo existe sellado: falla Luhn y no aparece en claro ni en la evidencia.
    const pans = new Set(llamadas.filter((l) => l.aad.includes("/mov-paula-tc-")).map((l) => /CREDITO (\d{16}) /.exec(l.plain)?.[1]));
    expect(pans.size).toBe(1);
    const pan = [...pans][0]!;
    expect(pan).toMatch(/^4000\d{12}$/);
    expect(pasaLuhn(pan)).toBe(false);
    for (const m of movs) expect(JSON.stringify(m)).not.toContain(pan);
    expect(JSON.stringify(evidencias)).not.toContain(pan);
    expect(JSON.stringify(evidencias)).not.toContain(pan.slice(-4));

    const mandatos = docs(seed, COLLECTIONS.mandates).filter((m) => m.ownerUid === "seed-paula");
    expect(mandatos).toHaveLength(1);
    expect(mandatos[0]).toMatchObject({ id: "mdt-paula-cobros", ownerUid: "seed-paula", estado: "vigente" });
    expect(mandatos[0]!.vigenteHasta as string > (grande.fecha as string)).toBe(true);
  });

  it("conteos por colección del seed", async () => {
    const { seed } = await correr();
    const c = conteosPorColeccion(seed);
    expect(c[COLLECTIONS.bankMovements]).toBe(37); // 10 de los casos base + 20 cargos con tarjeta de Paula + 7 del Modo cuadre de Rodrigo
    expect(c[COLLECTIONS.mandates]).toBe(2); // Paula (T-42) y Rodrigo → Diego (T-10c)
    expect(c[COLLECTIONS.alerts]).toBeUndefined(); // las alertas las crea el análisis, no el seed
  });

  it("panSinteticoInvalido siempre falla Luhn y pasaLuhn reconoce números válidos", () => {
    expect(pasaLuhn("4111111111111111")).toBe(true); // número de prueba público
    expect(pasaLuhn("4111111111111112")).toBe(false);
    for (const cuerpo of ["400000000000000", "400012345678901", "400099999999999", "411111111111111"]) {
      const pan = panSinteticoInvalido(cuerpo);
      expect(pan.startsWith(cuerpo)).toBe(true);
      expect(pan).toHaveLength(16);
      expect(pasaLuhn(pan)).toBe(false);
    }
    expect(() => panSinteticoInvalido("123")).toThrow(RangeError);
  });
});

describe("pagos preparados del seed (T-10c)", () => {
  it("el mandato de Rodrigo tiene un JWS válido para su uid y no para otro", async () => {
    const { seed } = await correr();
    const m = MandateSchema.parse(docs(seed, COLLECTIONS.mandates).find((d) => d.id === "mdt-rodrigo-diego"));
    expect(m).toMatchObject({ ownerUid: "seed-rodrigo", estado: "vigente", contraparteIds: ["seed-diego"], operaciones: ["aceptar_cobro"] });
    const clave = derivarClaveMandato(PEPPER_TOKENS_DEMO);
    expect(verificarFirmaMandato(clave, m.firma, "seed-rodrigo", m)).toEqual({ ok: true });
    expect(verificarFirmaMandato(clave, m.firma, "seed-diego", m).ok).toBe(false);
    expect(m.textoLegible).toMatch(/^kuadrAI puede preparar pagos hasta \$300\.000 por pago .* a Diego .*; tú confirmas cada pago\.$/);
  });

  it("un cobro de Diego queda listo y el otro bloqueado (misma lógica que el servidor)", async () => {
    const { seed } = await correr();
    const acuerdo = AgreementSchema.parse(docs(seed, COLLECTIONS.agreements).find((d) => d.id === "agr-diego-austral"));
    const mandato = MandateSchema.parse(docs(seed, COLLECTIONS.mandates).find((d) => d.id === "mdt-rodrigo-diego"));
    const confirmados = new Set(
      docs(seed, COLLECTIONS.confirmations)
        .map((c) => ConfirmationSchema.parse(c))
        .filter((c) => c.agreementId === acuerdo.id && c.decision === "confirmado" && c.usadoEn !== undefined)
        .flatMap((c) => c.entryIdsConfirmados.map((id) => `${c.id}/${id}`)),
    );
    const servicios = docs(seed, COLLECTIONS.services)
      .map((d) => ServiceEntrySchema.parse(d))
      .filter((s) => s.agreementId === acuerdo.id)
      .map((s) => ({ fecha: s.fecha, estado: s.estado, confirmadoPorCliente: s.estado === "confirmado" && confirmados.has(`${s.confirmationId}/${s.id}`) }));
    const boletas = docs(seed, COLLECTIONS.receipts).map((d) => ReceiptSchema.parse(d)).filter((r) => r.agreementId === acuerdo.id);
    const cobros = docs(seed, COLLECTIONS.charges)
      .map((d) => ChargeSchema.parse(d))
      .filter((c) => c.origen.tipo === "acuerdo" && c.origen.id === acuerdo.id && (c.estado === "enviado" || c.estado === "pendiente"));
    expect(cobros.map((c) => c.id).sort()).toEqual(["chg-diego-002", "chg-diego-003"]);
    const clave = derivarClaveMandato(PEPPER_TOKENS_DEMO);
    const resultado = Object.fromEntries(
      cobros.map((c) => {
        const ev = evaluarPagoPreparado({
          cobro: c,
          acumuladoDiarioDestinatario: 0,
          acuerdo,
          servicios,
          // chg-diego-001 (conciliado) consume rcpt-diego-001: una boleta respalda un solo cobro.
          boleta: boletas.find((r) => r.id !== "rcpt-diego-001" && (r.conRetencion ? r.liquido : r.bruto) === c.monto && r.cruce?.estado === "calza") ?? null,
          riesgo: { retencionActiva: false, alertasAbiertas: 0 },
          mandato: {
            firmaValida: verificarFirmaMandato(clave, mandato.firma, "seed-rodrigo", mandato).ok,
            verificacion: verificarMandato(mandato, { tipo: "aceptar_cobro", contraparteId: c.ownerUid, monto: c.monto, fecha: "2026-12-05" }),
          },
          segundaAprobacion: { otorgada: false },
          permitirHostMock: true,
        });
        return [c.id, ev];
      }),
    );
    expect(resultado["chg-diego-002"]).toMatchObject({ estado: "listo", motivosBloqueo: [] });
    expect(resultado["chg-diego-003"]).toMatchObject({ estado: "bloqueado", verificaciones: { documentoCalza: false, dentroDeMandato: true } });
  });
});

describe("cuenta de cobro de Diego para la wallet (T-44c)", () => {
  it("el titular calza con el emisor de sus boletas, está activa hace más de 24 h y tiene su reserva", async () => {
    const { seed, llamadas } = await correr();
    const cuentas = docs(seed, COLLECTIONS.payoutAccounts).map((d) => PayoutAccountSchema.parse(d));
    expect(cuentas).toHaveLength(1);
    const cuenta = cuentas[0]!;
    expect(cuenta).toMatchObject({ ownerUid: "seed-diego", estado: "activa", bancoCodigo: "0001", tipoCuenta: "2", ultimos4: "0987" });
    expect(AHORA - cuenta.activadaEn!).toBeGreaterThan(24 * 3_600_000);
    expect(cuenta.cuentaIndex).toBe(indiceCuentaBancaria("0001", "123450987"));
    expect(cuenta.id).toBe(idCuentaCobroSeed("seed-diego", cuenta.cuentaIndex));

    // El RUT sellado de la cuenta es el del perfil de Diego, y sus boletas llevan ese mismo blind index.
    const rutSellado = llamadas.find((l) => l.aad === `seed-diego:payoutAccounts/${cuenta.id}` && /^\d{7,8}-[\dK]$/.test(l.plain))!.plain;
    expect(cuenta.titularRutIndex).toBe(indiceRut(rutSellado));
    const perfil = docs(seed, COLLECTIONS.users).find((u) => u.uid === "seed-diego")!;
    expect(perfil.rutIndex).toBe(cuenta.titularRutIndex);
    const boletas = docs(seed, COLLECTIONS.receipts).map((d) => ReceiptSchema.parse(d));
    for (const b of boletas.filter((r) => r.ownerUid === "seed-diego")) expect(b.emisorRutIndex).toBe(cuenta.titularRutIndex);
    expect(boletas.every((b) => b.emisorRutIndex !== undefined)).toBe(true);
    const paula = boletas.find((b) => b.ownerUid === "seed-paula")!;
    expect(paula.emisorRutIndex).toBe(docs(seed, COLLECTIONS.users).find((u) => u.uid === "seed-paula")!.rutIndex);

    const reservas = docs(seed, COLLECTIONS.payoutAccountIndex).map((d) => PayoutAccountIndexSchema.parse(d));
    expect(reservas).toEqual([expect.objectContaining({ id: cuenta.cuentaIndex, ownerUid: "seed-diego", payoutAccountId: cuenta.id })]);

    // Nada de la cuenta en claro.
    const json = JSON.stringify(cuenta);
    for (const dato of ["00123450987", "123450987", rutSellado, "Diego Morales"]) expect(json).not.toContain(dato);
  });
});

describe("payout histórico de la wallet (T-44c, demo)", () => {
  it("hay un success previo hacia la cuenta de Diego, coherente con su cobro pagado y su pago preparado", async () => {
    const { seed } = await correr();
    const cuenta = PayoutAccountSchema.parse(docs(seed, COLLECTIONS.payoutAccounts)[0]);
    const payouts = docs(seed, COLLECTIONS.payouts).map((d) => PayoutSchema.parse(d));
    expect(payouts).toHaveLength(1);
    const p = payouts[0]!;
    expect(p).toMatchObject({ id: "pp-chg-diego-wallet-01", ownerUid: "seed-rodrigo", cobradorId: "seed-diego", payoutAccountId: cuenta.id, estado: "success" });
    // Después de activar la cuenta y dentro del tope del primer payout.
    expect(p.creadoEn).toBeGreaterThan(cuenta.activadaEn! + 24 * 3_600_000);
    expect(p.monto).toBeLessThanOrEqual(100_000);

    const cobro = ChargeSchema.parse(docs(seed, COLLECTIONS.charges).find((c) => c.id === p.chargeId));
    expect(cobro).toMatchObject({ ownerUid: "seed-diego", estado: "pagado", ultimoMotivo: "pagado_por_payout", monto: p.monto, origen: { tipo: "acuerdo", id: "agr-diego-austral" } });
    const pp = PreparedPaymentSchema.parse(docs(seed, COLLECTIONS.preparedPayments).find((d) => d.id === p.preparedPaymentId));
    expect(pp).toMatchObject({ ownerUid: "seed-rodrigo", chargeId: cobro.id, cobradorId: "seed-diego", monto: p.monto, estado: "pagado_por_usuario" });

    // El pago de la demo (chg-diego-002) supera $100.000: sin este success caería en el tope del primer payout.
    const demo = ChargeSchema.parse(docs(seed, COLLECTIONS.charges).find((c) => c.id === "chg-diego-002"));
    expect(demo.monto).toBeGreaterThan(100_000);
    expect(demo.monto).toBeLessThanOrEqual(300_000);
  });
});

describe("WhatsApp simulado del seed (T-45)", () => {
  it("Camila tiene su número de demo vinculado por blind index tel:v1:, sellado y sin el número en claro", async () => {
    const { seed, llamadas } = await correr();
    const vinculos = seed.documentos.filter((d) => d.coleccion === COLLECTIONS.waVinculos);
    expect(vinculos).toHaveLength(1);
    const indice = indiceTelefono(TELEFONO_WHATSAPP_DEMO);
    expect(vinculos[0]).toMatchObject({ id: indice, ownerUid: "seed-camila", data: { telefonoIndex: indice, estado: "activo" } });
    expect(llamadas).toContainEqual({ plain: TELEFONO_WHATSAPP_DEMO, aad: `seed-camila:waVinculos/${indice}` });
    const mensajes = seed.documentos.filter((d) => d.coleccion === COLLECTIONS.waMensajes);
    expect(mensajes.map((m) => m.data.direccion)).toEqual(["entrante", "saliente"]);
    const crudo = JSON.stringify(seed.documentos.filter((d) => d.coleccion.startsWith("wa")));
    expect(crudo).not.toContain("56900007777");
    expect(crudo).not.toContain("Hola");
  });
});

describe("Entender mi plata del seed (T-47)", () => {
  it("Camila tiene un consentimiento de finanzas abiertas vigente, con plazo, para explicar sus gastos", async () => {
    const { seed } = await correr();
    const c = ConsentSchema.parse(docs(seed, COLLECTIONS.consents).find((d) => d.id === ID_CONSENT_ENTENDER_CAMILA));
    expect(c).toMatchObject({ ownerUid: "seed-camila", tipo: "open_finance", estado: "autorizado", institucion: "Banco Demo (mock)" });
    expect(c.finalidad).toBe("Explicarte en lenguaje simple en qué se te va la plata.");
    expect(c.datos).toEqual(expect.arrayContaining(["transacciones", "saldos"]));
    expect(ID_CONSENT_ENTENDER_CAMILA).toMatch(/^of-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    // Con plazo (no de un solo uso): vence después de hoy y no el mismo día en que se otorgó.
    expect(c.vigenteHasta > "2026-12-05").toBe(true);
    // No agrega movimientos bancarios: la cartola de la demo la entrega el mock de finanzas abiertas.
    expect(conteosPorColeccion(seed)[COLLECTIONS.bankMovements]).toBe(37);
  });
});
