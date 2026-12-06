/**
 * Tests de la Server Action `subirRcv` con Firestore en memoria, el
 * registrador REAL de auditoría y el sellador real en modo emulador
 * (KEK y pepper de prueba). Se reemplazan sesión, Admin SDK y `next/cache`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aadPara, blindIndexRut, verificarCadena } from "@kuadrai/crypto";
import { calcularDv, type AuditEvent, type SealedBox } from "@kuadrai/shared";
import { crearFirestoreMemoria, type FirestoreMemoria } from "@/test/firestore-memoria";

type Sesion = { uid: string; roles: string[] };

const h = vi.hoisted(() => ({
  fs: null as unknown as FirestoreMemoria,
  sesion: null as Sesion | null,
  refresh: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({ firestoreAdmin: () => h.fs.db, appAdmin: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  requerirSesion: async () => {
    if (!h.sesion) throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login" });
    return h.sesion;
  },
}));
vi.mock("next/cache", () => ({ refresh: h.refresh, revalidatePath: vi.fn() }));

// Modo emulador: el sellador usa la KEK de prueba y el pepper demo (como el seed).
vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "true");
vi.stubEnv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8080");
vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
vi.stubEnv("K_SERVICE", "");
vi.stubEnv("FIREBASE_APP_HOSTING", "");

const { subirRcv } = await import("./acciones");
const { obtenerSealer, pepperBlindIndex } = await import("@/lib/crypto/sealer");
const { sembrarConsentimiento } = await import("./consentimiento-prueba");

const UID = "u-camila";
const T0 = Date.UTC(2026, 10, 15, 15, 0, 0);

const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_A = rut(77_100_200);
const RUT_B = rut(76_543_210);
const CUERPOS = ["77100200", "76543210", "77.100.200", "76.543.210"];

const ENCABEZADO = "Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;Monto IVA Recuperable;Monto Total";
const fila = (n: number, r: string, razon: string, folio: string, total = "119.000") =>
  [n, "33", "Del Giro", r, razon, folio, "15/10/2026", "0", "100.000", "19.000", total].join(";");
const csv = (...filas: string[]) => [ENCABEZADO, ...filas].join("\r\n");

function form(contenido: BlobPart | null, opciones: { nombre?: string; tipo?: string; registro?: string | null } = {}): FormData {
  const fd = new FormData();
  const registro = opciones.registro === undefined ? "compras" : opciones.registro;
  if (registro !== null) fd.set("registro", registro);
  if (contenido !== null) fd.set("archivo", new File([contenido], opciones.nombre ?? "rcv.csv", { type: opciones.tipo ?? "text/csv" }));
  return fd;
}

const auditoria = () => (Object.values(h.fs.docs("audit")) as unknown as AuditEvent[]).sort((a, b) => a.id.localeCompare(b.id));
const docsDe = (uid = UID) => Object.values(h.fs.docs("taxDocuments")).filter((d) => d.ownerUid === uid);

/** Todo el estado de Firestore (todas las colecciones escritas) como texto. */
function estadoCompleto(): string {
  const cols = new Set(h.fs.commits.flat().map((w) => w.col));
  return JSON.stringify([...cols].map((c) => [c, h.fs.docs(c)]));
}

function cadenaValida(): boolean {
  const cabeza = h.fs.leer("auditHeads", UID) as { hash: string };
  return verificarCadena(auditoria(), { cabezaEsperada: cabeza.hash }).ok;
}

afterAll(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

beforeEach(() => {
  h.fs = crearFirestoreMemoria();
  // Caso feliz: consentimiento del archivo RCV autorizado y vigente.
  sembrarConsentimiento(h.fs, UID, "rcv_archivo");
  h.sesion = { uid: UID, roles: ["pyme"] };
  h.refresh.mockClear();
  vi.setSystemTime(T0);
});

describe("subirRcv: sesión", () => {
  it("sin sesión rechaza y no escribe", async () => {
    h.sesion = null;
    await expect(subirRcv(null, form(csv(fila(1, RUT_A, "Quillay SpA", "1"))))).rejects.toThrow("NEXT_REDIRECT");
    expect(h.fs.commits).toHaveLength(0);
  });
});

describe("subirRcv: CSV válido", () => {
  it("guarda con rutSealed y rutIndex, y el RUT no aparece en claro en ningún documento de Firestore", async () => {
    const r = await subirRcv(null, form(csv(fila(1, RUT_A, "Distribuidora Quillay SpA", "1201"), fila(2, RUT_B, "Ferretería El Roble Ltda.", "88"))));
    expect(r).toEqual({ ok: true, mensaje: "Importamos 2 documentos (2 nuevos). Todas las filas eran válidas." });
    expect(h.refresh).toHaveBeenCalledTimes(1);

    const docs = docsDe();
    expect(docs).toHaveLength(2);
    const sealer = obtenerSealer();
    const rutsAbiertos: string[] = [];
    for (const d of docs) {
      expect(d).toMatchObject({ origen: "rcv_archivo", direccion: "recibido", ownerUid: UID, creadoEn: T0 });
      expect(typeof d.rutIndex).toBe("string");
      expect(d.rutSealed).toBeTypeOf("object");
      // El sello está atado al dueño y a la ruta del documento (AAD).
      rutsAbiertos.push(await sealer.open(d.rutSealed as SealedBox, aadPara(UID, `taxDocuments/${String(d.id)}`)));
      await expect(sealer.open(d.rutSealed as SealedBox, aadPara("u-otra", `taxDocuments/${String(d.id)}`))).rejects.toThrow();
      expect(d.rutIndex).toBe(blindIndexRut(rutsAbiertos.at(-1)!, pepperBlindIndex()));
    }
    expect(rutsAbiertos.sort()).toEqual([RUT_A, RUT_B].sort());

    const todo = estadoCompleto();
    for (const c of [RUT_A, RUT_B, ...CUERPOS]) expect(todo).not.toContain(c);

    // Documentos y auditoría en el mismo lote.
    const lote = h.fs.commits.at(-1)!;
    expect(new Set(lote.map((w) => w.col))).toEqual(new Set(["taxDocuments", "audit", "auditHeads"]));
    const ev = auditoria();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      accion: "sii.rcv_importar",
      resultado: "ok",
      recurso: { coleccion: "taxDocuments", id: "sii-rcv_archivo" },
      motivo: "registro=compras filas=2 validas=2 rechazadas=0 nuevos=2 actualizados=0",
    });
    expect(cadenaValida()).toBe(true);
  });

  it("ventas se guarda como emitido; reimportar es idempotente; el mismo documento repetido queda una vez", async () => {
    const archivo = csv(fila(1, RUT_A, "Cliente Uno SpA", "10", "100"), fila(2, RUT_A, "Cliente Uno SpA", "10", "200"));
    const r1 = await subirRcv(null, form(archivo, { registro: "ventas", tipo: "application/vnd.ms-excel", nombre: "VENTAS.CSV" }));
    expect(r1.ok).toBe(true);
    expect(r1.mensaje).toMatch(/^Importamos 1 documentos \(1 nuevos\)/);
    expect(docsDe()).toHaveLength(1);
    expect(docsDe()[0]).toMatchObject({ direccion: "emitido", total: 200 });

    vi.setSystemTime(T0 + 1000);
    const r2 = await subirRcv(null, form(archivo, { registro: "ventas", tipo: "" }));
    expect(r2.mensaje).toMatch(/\(0 nuevos\)/);
    expect(docsDe()).toHaveLength(1);
    expect(docsDe()[0]).toMatchObject({ creadoEn: T0, actualizadoEn: T0 + 1000 });
    expect(auditoria().at(-1)!.motivo).toBe("registro=ventas filas=2 validas=2 rechazadas=0 nuevos=0 actualizados=1");
  });

  // T-46: las columnas del RCV no están verificadas: nada del RCV escribe `emisorRutIndex` ni crea boletas.
  it("RCV no verificado: ni ventas ni compras crean receipts ni escriben emisorRutIndex, aunque el usuario sea freelancer", async () => {
    h.sesion = { uid: UID, roles: ["freelancer"] };
    // Una fila BHE (no viene en el RCV) se rechaza; la factura sí se importa, sin índice de emisor.
    const bhe = ["3", "BHE", "Del Giro", RUT_A, "Cliente Uno SpA", "77", "15/10/2026", "0", "100.000", "0", "100.000"].join(";");
    const r = await subirRcv(null, form(csv(fila(1, RUT_A, "Cliente Uno SpA", "10"), bhe), { registro: "ventas" }));
    expect(r.ok).toBe(true);
    expect(r.detalles?.some((d) => /tipo de documento no soportado/.test(d))).toBe(true);
    await subirRcv(null, form(csv(fila(1, RUT_B, "Proveedor SpA", "11")), { registro: "compras" }));
    expect(Object.keys(h.fs.docs("receipts"))).toHaveLength(0);
    expect(estadoCompleto()).not.toContain("emisorRutIndex");
    expect(h.fs.commits.flat().some((w) => w.col === "receipts")).toBe(false);
  });

  it("mismo folio con proveedores distintos son documentos distintos", async () => {
    await subirRcv(null, form(csv(fila(1, RUT_A, "Uno SpA", "5"), fila(2, RUT_B, "Dos SpA", "5"))));
    expect(docsDe()).toHaveLength(2);
  });

  it("filas inválidas: importa las válidas y detalla las rechazadas sin su contenido", async () => {
    const malas = Array.from({ length: 12 }, (_, i) => fila(i + 2, "11111111-2", `Razon Secreta ${i}`, String(100 + i)));
    const r = await subirRcv(null, form(csv(fila(1, RUT_A, "Buena SpA", "1"), ...malas)));
    expect(r.ok).toBe(true);
    expect(r.mensaje).toBe("Importamos 1 documentos (1 nuevos). 12 filas no se importaron.");
    expect(r.detalles).toHaveLength(11);
    expect(r.detalles![0]).toBe("Fila 2: RUT inválido (columna rut).");
    expect(r.detalles!.at(-1)).toBe("Y 2 filas más con problemas.");
    expect(JSON.stringify(r)).not.toMatch(/Razon Secreta|11111111/);
    expect(auditoria()[0]!.motivo).toBe("registro=compras filas=13 validas=1 rechazadas=12 nuevos=1 actualizados=0");
  });
});

describe("subirRcv: archivos inválidos", () => {
  async function esperarError(fd: FormData, mensaje: string | RegExp, codigo: string) {
    const r = await subirRcv(null, fd);
    expect(r.ok).toBe(false);
    if (typeof mensaje === "string") expect(r.mensaje).toBe(mensaje);
    else expect(r.mensaje).toMatch(mensaje);
    expect(docsDe()).toHaveLength(0);
    const ev = auditoria();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ accion: "sii.rcv_importar", resultado: "error", motivo: `codigo=${codigo}`, recurso: { id: "sii-rcv_archivo" } });
    expect(cadenaValida()).toBe(true);
    return r;
  }

  it("archivo vacío", async () => {
    await esperarError(form(""), "El archivo está vacío.", "vacio");
  });

  it("archivo de más de 512 KB", async () => {
    const grande = csv(fila(1, RUT_A, "Grande SpA", "1")) + "\r\n" + "x".repeat(512 * 1024);
    const r = await esperarError(form(grande), "El archivo supera el máximo de 512 KB.", "archivo_muy_grande");
    expect(JSON.stringify(r)).not.toContain(RUT_A);
  });

  it("exactamente 512 KB pasa la validación del tamaño", async () => {
    const base = csv(fila(1, RUT_A, "Justo SpA", "1")) + "\r\n";
    const relleno = 512 * 1024 - new TextEncoder().encode(base).length;
    const r = await subirRcv(null, form(base + " ".repeat(relleno)));
    expect(auditoria()[0]!.motivo).not.toBe("codigo=archivo_muy_grande");
    expect(r.mensaje).not.toMatch(/512 KB/);
  });

  it("extensión .txt", async () => {
    await esperarError(form(csv(fila(1, RUT_A, "Texto SpA", "1")), { nombre: "rcv.txt", tipo: "text/plain" }), "El archivo debe ser .csv (text/csv).", "tipo_invalido");
  });

  it("nombre .csv con tipo no permitido", async () => {
    await esperarError(form(csv(fila(1, RUT_A, "Pdf SpA", "1")), { tipo: "application/pdf" }), "El archivo debe ser .csv (text/csv).", "tipo_invalido");
  });

  it("celda con fórmula '=': no importa nada, y ni la respuesta ni la auditoría llevan el contenido", async () => {
    const r = await esperarError(
      form(csv(fila(1, RUT_A, '=HYPERLINK("http://malo.example","clic")', "1"))),
      "No encontramos filas válidas para importar.",
      "sin_filas_validas rechazadas=1",
    );
    expect(r.detalles).toEqual(["Fila 1: contiene una fórmula o un carácter no permitido al inicio (columna razonSocial)."]);
    const texto = JSON.stringify(r) + estadoCompleto();
    for (const c of ["HYPERLINK", "malo.example", RUT_A, ...CUERPOS]) expect(texto).not.toContain(c);
  });

  it("sin archivo", async () => {
    await esperarError(form(null), "Elige el archivo CSV del RCV.", "sin_archivo");
  });

  it("archivo como texto en vez de File", async () => {
    const fd = form(null);
    fd.set("archivo", "no soy un archivo");
    await esperarError(fd, "Elige el archivo CSV del RCV.", "sin_archivo");
  });

  it("registro inválido o ausente", async () => {
    await esperarError(form(csv(fila(1, RUT_A, "X SpA", "1")), { registro: "boletas" }), "Elige si el archivo es de compras o de ventas.", "registro_invalido");
  });

  it("CSV sin las columnas del RCV", async () => {
    await esperarError(form("a;b;c\r\n1;2;3"), /No encontramos las columnas esperadas/, "columnas_faltantes");
  });

  it("CSV mal formado", async () => {
    await esperarError(form('Tipo Doc;RUT Proveedor\r\n"abierta;2'), /no parece un CSV válido/, "formato_invalido");
  });

  it("si no se puede leer el archivo", async () => {
    class ArchivoRoto extends File {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.reject(new Error("io"));
      }
    }
    const fd = form(null);
    // FormData puede clonar el File: se reemplaza `get` para entregar la instancia rota.
    const roto = new ArchivoRoto(["x;y"], "rcv.csv", { type: "text/csv" });
    const original = fd.get.bind(fd);
    fd.get = (k: string) => (k === "archivo" ? roto : original(k));
    await esperarError(fd, "No pudimos leer el archivo.", "lectura");
  });

  it("si el guardado falla (id de otro dueño), no escribe documentos y audita codigo=guardar", async () => {
    const archivo = csv(fila(1, RUT_A, "Uno SpA", "1"), fila(2, RUT_B, "Dos SpA", "2"));
    await subirRcv(null, form(archivo));
    const [id, doc] = Object.entries(h.fs.docs("taxDocuments"))[0]!;
    h.fs.sembrar("taxDocuments", id, { ...doc, ownerUid: "u-otra" });
    const antes = h.fs.docs("taxDocuments");
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const r = await subirRcv(null, form(archivo));
    expect(r).toEqual({ ok: false, mensaje: "No pudimos guardar los documentos. Inténtalo de nuevo." });
    expect(h.fs.docs("taxDocuments")).toEqual(antes);
    expect(auditoria().at(-1)).toMatchObject({ resultado: "error", motivo: "codigo=guardar" });
    expect(errorLog).toHaveBeenCalledWith("subirRcv: fallo al guardar", "ConflictoDeDuenoError");
    errorLog.mockRestore();
  });
});

describe("subirRcv: límite de frecuencia", () => {
  it("permite 10 subidas por hora en rateLimits/{uid}.rcvUpload sin pisar siiSync", async () => {
    h.fs.sembrar("rateLimits", UID, { siiSync: { ventanaInicio: 7, n: 1 } });
    const archivo = csv(fila(1, RUT_A, "Uno SpA", "1"));
    for (let i = 0; i < 10; i++) {
      vi.setSystemTime(T0 + i * 60_000);
      expect((await subirRcv(null, form(archivo))).ok).toBe(true);
    }
    expect(h.fs.leer("rateLimits", UID)).toEqual({ siiSync: { ventanaInicio: 7, n: 1 }, rcvUpload: { ventanaInicio: T0, n: 10 } });

    vi.setSystemTime(T0 + 30 * 60_000);
    const r = await subirRcv(null, form(archivo));
    expect(r).toEqual({ ok: false, mensaje: "Espera un momento: alcanzaste el máximo por ahora. Podrás intentarlo de nuevo en 30 minutos." });
    expect(auditoria()).toHaveLength(10);

    vi.setSystemTime(T0 + 3_600_000);
    expect((await subirRcv(null, form(archivo))).ok).toBe(true);
    expect(h.fs.leer("rateLimits", UID)).toMatchObject({ rcvUpload: { ventanaInicio: T0 + 3_600_000, n: 1 } });
  });

  it("los intentos inválidos NO consumen el límite (se consume tras validar, antes de procesar)", async () => {
    for (let i = 0; i < 12; i++) await subirRcv(null, form(""));
    await subirRcv(null, form(csv(fila(1, RUT_A, "Uno SpA", "1")), { nombre: "rcv.txt", tipo: "text/plain" }));
    await subirRcv(null, form(csv(fila(1, RUT_A, "Uno SpA", "1")), { registro: "boletas" }));
    expect(h.fs.leer("rateLimits", UID)).toBeUndefined();
    const r = await subirRcv(null, form(csv(fila(1, RUT_A, "Uno SpA", "1"))));
    expect(r.ok).toBe(true);
    expect(h.fs.leer("rateLimits", UID)).toEqual({ rcvUpload: { ventanaInicio: T0, n: 1 } });
    expect(docsDe()).toHaveLength(1);
  });

  it("un archivo válido pero con contenido rechazado por el parser sí consume (ya se procesó)", async () => {
    await subirRcv(null, form("a;b;c\r\n1;2;3"));
    expect(h.fs.leer("rateLimits", UID)).toEqual({ rcvUpload: { ventanaInicio: T0, n: 1 } });
  });
});

describe("subirRcv: consentimiento", () => {
  const MENSAJE = "Para importar tu archivo del RCV, primero acepta el consentimiento de esta sección.";

  it.each([
    ["sin consentimiento", () => h.fs.sembrar("consents", `cons-${UID}-rcv_archivo`, { ownerUid: "nadie" })],
    ["revocado", () => sembrarConsentimiento(h.fs, UID, "rcv_archivo", { estado: "revocado", revocadoEn: 2 })],
    ["vencido", () => sembrarConsentimiento(h.fs, UID, "rcv_archivo", { vigenteHasta: "2026-01-01" })],
    ["solo el de la demo (otro origen)", () => {
      sembrarConsentimiento(h.fs, UID, "rcv_archivo", { estado: "rechazado" });
      sembrarConsentimiento(h.fs, UID, "mock");
    }],
  ])("%s → rechaza sin leer el archivo ni sellar RUT, sin gastar el límite, y audita", async (_caso, preparar) => {
    preparar();
    const r = await subirRcv(null, form(csv(fila(1, RUT_A, "Uno SpA", "1"))));
    expect(r).toEqual({ ok: false, mensaje: MENSAJE });
    expect(docsDe()).toHaveLength(0);
    expect(h.fs.leer("rateLimits", UID)).toBeUndefined();
    expect(auditoria()).toHaveLength(1);
    expect(auditoria()[0]).toMatchObject({ accion: "sii.rcv_importar", resultado: "rechazado", motivo: "codigo=sin_consentimiento" });
    expect(estadoCompleto()).not.toContain(RUT_A);
  });

  it("si se revoca justo antes de guardar, la transacción lo detecta y no escribe documentos", async () => {
    const db = h.fs.db;
    const original = db.runTransaction.bind(db);
    let n = 0;
    db.runTransaction = (async (fn: Parameters<typeof original>[0]) => {
      n += 1;
      if (n === 2) sembrarConsentimiento(h.fs, UID, "rcv_archivo", { estado: "revocado", revocadoEn: 3 });
      return original(fn);
    }) as typeof db.runTransaction;
    const r = await subirRcv(null, form(csv(fila(1, RUT_A, "Uno SpA", "1"))));
    expect(r).toEqual({ ok: false, mensaje: MENSAJE });
    expect(docsDe()).toHaveLength(0);
    expect(auditoria().at(-1)).toMatchObject({ resultado: "rechazado", motivo: "codigo=sin_consentimiento" });
  });
});
