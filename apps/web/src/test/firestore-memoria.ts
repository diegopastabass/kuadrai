/**
 * Firestore en memoria para tests unitarios de la capa de servidor
 * (Server Actions, repositorios, consultas). Imita el subconjunto del Admin SDK
 * que usa apps/web:
 *
 * - `collection(c).doc(id)` con `get`, `set` (con `{ merge }`), `update`, `delete`
 * - consultas `where` (==, !=, in, not-in, <, <=, >, >=, array-contains),
 *   `orderBy`, `limit`, `select` (proyecta: `data()` trae solo esos campos) y
 *   `get`, más `count().get()` (agregación: `data().count`)
 * - `lecturas`: lecturas facturables aproximadas (como Firestore: una por
 *   documento devuelto, mínimo una por consulta; `count()` cobra una por cada
 *   1.000 entradas, mínimo una). Sirve para medir que una vista lee poco.
 * - `fallarConsultasEn(col)`: toda lectura sobre esa colección lanza (fuente caída).
 * - `runTransaction` con `get`, `getAll`, `create`, `set`, `update` y `delete`.
 *   Exige leer antes de escribir, aplica todo al final o nada si el callback
 *   lanza, y `create` falla si el documento ya existe.
 *
 * No es un emulador: no hay reglas, índices, FieldValue ni Timestamps (el
 * código de kuadrAI guarda instantes como número). Cada test crea su instancia
 * con `crearFirestoreMemoria()` y la entrega por `vi.mock` de
 * `@/lib/firebase/admin`.
 */

export type Datos = Record<string, unknown>;

export interface Escritura {
  op: "create" | "set" | "update" | "delete";
  col: string;
  id: string;
  datos?: Datos;
  merge?: boolean;
  /** true si vino de una transacción. */
  enTransaccion: boolean;
}

type Op = "==" | "!=" | "in" | "not-in" | "<" | "<=" | ">" | ">=" | "array-contains";
interface Filtro {
  campo: string;
  op: Op;
  valor: unknown;
}

const clonar = <T>(x: T): T => (x === undefined ? x : structuredClone(x));

function leerCampo(d: Datos, campo: string): unknown {
  return campo.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Datos)[k] : undefined), d);
}

function cumple(d: Datos, f: Filtro): boolean {
  const v = leerCampo(d, f.campo);
  switch (f.op) {
    case "==":
      return v === f.valor;
    case "!=":
      return v !== undefined && v !== f.valor;
    case "in":
      return (f.valor as unknown[]).includes(v);
    case "not-in":
      return v !== undefined && !(f.valor as unknown[]).includes(v);
    case "array-contains":
      return Array.isArray(v) && v.includes(f.valor);
    default: {
      if (typeof v !== typeof f.valor || v === undefined || v === null) return false;
      const a = v as number | string;
      const b = f.valor as number | string;
      return f.op === "<" ? a < b : f.op === "<=" ? a <= b : f.op === ">" ? a > b : a >= b;
    }
  }
}

function mezclar(base: Datos, parche: Datos): Datos {
  const out: Datos = { ...base };
  for (const [k, v] of Object.entries(parche)) {
    const actual = out[k];
    out[k] =
      v && typeof v === "object" && !Array.isArray(v) && actual && typeof actual === "object" && !Array.isArray(actual)
        ? mezclar(actual as Datos, v as Datos)
        : v;
  }
  return out;
}

export interface SnapDoc {
  id: string;
  exists: boolean;
  ref: RefDoc;
  data(): Datos | undefined;
  get(campo: string): unknown;
}

export interface SnapConsulta {
  docs: SnapDoc[];
  empty: boolean;
  size: number;
  forEach(fn: (d: SnapDoc) => void): void;
}

export interface RefDoc {
  readonly tipo: "doc";
  readonly id: string;
  readonly path: string;
  readonly col: string;
  get(): Promise<SnapDoc>;
  set(datos: Datos, opciones?: { merge?: boolean }): Promise<void>;
  update(datos: Datos): Promise<void>;
  delete(): Promise<void>;
}

export interface Consulta {
  readonly tipo: "query";
  where(campo: string, op: Op, valor: unknown): Consulta;
  orderBy(campo: string, dir?: "asc" | "desc"): Consulta;
  limit(n: number): Consulta;
  select(...campos: string[]): Consulta;
  get(): Promise<SnapConsulta>;
  count(): { get(): Promise<{ data(): { count: number } }> };
}

/** Copia solo los campos pedidos (con rutas "a.b"), como `select` de Firestore. */
function proyectar(d: Datos, campos: readonly string[]): Datos {
  const out: Datos = {};
  for (const campo of campos) {
    const v = leerCampo(d, campo);
    if (v === undefined) continue;
    const partes = campo.split(".");
    let destino = out;
    for (const k of partes.slice(0, -1)) destino = (destino[k] ??= {}) as Datos;
    destino[partes.at(-1)!] = clonar(v);
  }
  return out;
}

export interface RefColeccion extends Consulta {
  doc(id?: string): RefDoc;
}

export function crearFirestoreMemoria(inicial: Record<string, Record<string, Datos>> = {}) {
  const colecciones = new Map<string, Map<string, Datos>>();
  /** Lotes aplicados en orden; una transacción es un lote, una escritura suelta también. */
  const commits: Escritura[][] = [];
  let transacciones = 0;
  let contadorIds = 0;
  /** Si se asigna, la próxima transacción lanza este error al intentar confirmar. */
  let fallarProximoCommit: Error | null = null;
  let lecturas = 0;
  const colsCaidas = new Set<string>();
  const revisarCaida = (nombre: string) => {
    if (colsCaidas.has(nombre)) throw Object.assign(new Error(`UNAVAILABLE: ${nombre}`), { code: 14 });
  };

  const col = (nombre: string) => {
    let m = colecciones.get(nombre);
    if (!m) colecciones.set(nombre, (m = new Map()));
    return m;
  };

  for (const [nombre, docs] of Object.entries(inicial)) {
    for (const [id, d] of Object.entries(docs)) col(nombre).set(id, clonar(d));
  }

  const snapDoc = (ref: RefDoc, d: Datos | undefined): SnapDoc => ({
    id: ref.id,
    exists: d !== undefined,
    ref,
    data: () => clonar(d),
    get: (campo) => (d ? clonar(leerCampo(d, campo)) : undefined),
  });

  const aplicar = (lote: Escritura[]) => {
    // Validar primero (atómico): create sobre existente o update sobre inexistente abortan todo.
    for (const w of lote) {
      const existe = col(w.col).has(w.id);
      if (w.op === "create" && existe) throw Object.assign(new Error(`ALREADY_EXISTS: ${w.col}/${w.id}`), { code: 6 });
      if (w.op === "update" && !existe && !lote.some((o) => o !== w && o.col === w.col && o.id === w.id && o.op !== "delete"))
        throw Object.assign(new Error(`NOT_FOUND: ${w.col}/${w.id}`), { code: 5 });
    }
    for (const w of lote) {
      const m = col(w.col);
      if (w.op === "delete") m.delete(w.id);
      else if (w.op === "update" || (w.op === "set" && w.merge)) m.set(w.id, mezclar(m.get(w.id) ?? {}, clonar(w.datos!)));
      else m.set(w.id, clonar(w.datos!));
    }
    commits.push(lote);
  };

  const refDoc = (nombre: string, id: string): RefDoc => {
    const ref: RefDoc = {
      tipo: "doc",
      id,
      col: nombre,
      path: `${nombre}/${id}`,
      get: async () => {
        revisarCaida(nombre);
        lecturas++;
        return snapDoc(ref, col(nombre).get(id));
      },
      set: async (datos, opciones) => aplicar([{ op: "set", col: nombre, id, datos, merge: opciones?.merge, enTransaccion: false }]),
      update: async (datos) => aplicar([{ op: "update", col: nombre, id, datos, enTransaccion: false }]),
      delete: async () => aplicar([{ op: "delete", col: nombre, id, enTransaccion: false }]),
    };
    return ref;
  };

  const filtrar = (nombre: string, filtros: Filtro[], orden: Array<[string, "asc" | "desc"]>, limite?: number): Array<[string, Datos]> => {
    let filas = [...col(nombre).entries()].filter(([, d]) => filtros.every((f) => cumple(d, f)));
    if (orden.length > 0) {
      filas = filas.sort(([, a], [, b]) => {
        for (const [campo, dir] of orden) {
          const va = leerCampo(a, campo) as number | string;
          const vb = leerCampo(b, campo) as number | string;
          if (va === vb) continue;
          const r = va < vb ? -1 : 1;
          return dir === "desc" ? -r : r;
        }
        return 0;
      });
    }
    if (limite !== undefined) filas = filas.slice(0, limite);
    return filas;
  };

  const ejecutar = (nombre: string, filtros: Filtro[], orden: Array<[string, "asc" | "desc"]>, limite?: number, campos?: readonly string[]): SnapConsulta => {
    revisarCaida(nombre);
    const filas = filtrar(nombre, filtros, orden, limite);
    lecturas += Math.max(1, filas.length);
    const docs = filas.map(([id, d]) => snapDoc(refDoc(nombre, id), campos ? proyectar(d, campos) : d));
    return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn) => docs.forEach(fn) };
  };

  const consulta = (
    nombre: string,
    filtros: Filtro[] = [],
    orden: Array<[string, "asc" | "desc"]> = [],
    limite?: number,
    campos?: readonly string[],
  ): Consulta & {
    _ejecutar: () => SnapConsulta;
  } => ({
    tipo: "query",
    where: (campo, op, valor) => consulta(nombre, [...filtros, { campo, op, valor }], orden, limite, campos),
    orderBy: (campo, dir = "asc") => consulta(nombre, filtros, [...orden, [campo, dir]], limite, campos),
    limit: (n) => consulta(nombre, filtros, orden, n, campos),
    select: (...c) => consulta(nombre, filtros, orden, limite, c),
    get: async () => ejecutar(nombre, filtros, orden, limite, campos),
    count: () => ({
      get: async () => {
        revisarCaida(nombre);
        const n = filtrar(nombre, filtros, orden, limite).length;
        lecturas += Math.max(1, Math.ceil(n / 1000));
        return { data: () => ({ count: n }) };
      },
    }),
    _ejecutar: () => ejecutar(nombre, filtros, orden, limite, campos),
  });

  /** `getAll(...refs, opciones?)`: el Admin SDK acepta un objeto de opciones al final (`fieldMask`). */
  const leerVarios = (args: ReadonlyArray<RefDoc | { fieldMask?: string[] }>): SnapDoc[] => {
    const refs = args.filter((a): a is RefDoc => (a as RefDoc).tipo === "doc");
    const opciones = args.find((a) => (a as RefDoc).tipo !== "doc") as { fieldMask?: string[] } | undefined;
    for (const r of refs) revisarCaida(r.col);
    lecturas += refs.length;
    return refs.map((r) => {
      const d = col(r.col).get(r.id);
      return snapDoc(r, d && opciones?.fieldMask ? proyectar(d, opciones.fieldMask) : d);
    });
  };

  class TransaccionMemoria {
    readonly escrituras: Escritura[] = [];
    private exigirLecturaPrimero() {
      if (this.escrituras.length > 0) throw new Error("Firestore: todas las lecturas deben ir antes de las escrituras en una transacción");
    }
    async get(ref: RefDoc | Consulta): Promise<SnapDoc & SnapConsulta> {
      this.exigirLecturaPrimero();
      if (ref.tipo === "doc") {
        revisarCaida(ref.col);
        lecturas++;
        return snapDoc(ref, col(ref.col).get(ref.id)) as SnapDoc & SnapConsulta;
      }
      return (ref as ReturnType<typeof consulta>)._ejecutar() as SnapDoc & SnapConsulta;
    }
    async getAll(...refs: Array<RefDoc | { fieldMask?: string[] }>): Promise<SnapDoc[]> {
      this.exigirLecturaPrimero();
      return leerVarios(refs);
    }
    create(ref: RefDoc, datos: Datos) {
      this.escrituras.push({ op: "create", col: ref.col, id: ref.id, datos: clonar(datos), enTransaccion: true });
      return this;
    }
    set(ref: RefDoc, datos: Datos, opciones?: { merge?: boolean }) {
      this.escrituras.push({ op: "set", col: ref.col, id: ref.id, datos: clonar(datos), merge: opciones?.merge, enTransaccion: true });
      return this;
    }
    update(ref: RefDoc, datos: Datos) {
      this.escrituras.push({ op: "update", col: ref.col, id: ref.id, datos: clonar(datos), enTransaccion: true });
      return this;
    }
    delete(ref: RefDoc) {
      this.escrituras.push({ op: "delete", col: ref.col, id: ref.id, enTransaccion: true });
      return this;
    }
  }

  const db = {
    collection(nombre: string): RefColeccion {
      return {
        ...consulta(nombre),
        doc: (id?: string) => refDoc(nombre, id ?? `auto-${++contadorIds}`),
      };
    },
    doc(ruta: string): RefDoc {
      const [nombre, id] = ruta.split("/");
      return refDoc(nombre!, id!);
    },
    async getAll(...refs: Array<RefDoc | { fieldMask?: string[] }>): Promise<SnapDoc[]> {
      return leerVarios(refs);
    },
    async runTransaction<T>(fn: (tx: TransaccionMemoria) => Promise<T>): Promise<T> {
      transacciones++;
      const tx = new TransaccionMemoria();
      const r = await fn(tx); // si lanza, no se aplica nada
      if (fallarProximoCommit) {
        const e = fallarProximoCommit;
        fallarProximoCommit = null;
        throw e;
      }
      aplicar(tx.escrituras);
      return r;
    },
  };

  return {
    /** Pásalo como valor de retorno de `firestoreAdmin()`. */
    db,
    /** Estado actual de una colección (copias). */
    docs(nombre: string): Record<string, Datos> {
      return Object.fromEntries([...col(nombre).entries()].map(([id, d]) => [id, clonar(d)]));
    },
    leer(nombre: string, id: string): Datos | undefined {
      return clonar(col(nombre).get(id));
    },
    sembrar(nombre: string, id: string, datos: Datos) {
      col(nombre).set(id, clonar(datos));
    },
    /** Lotes confirmados, en orden. */
    commits,
    /** Escrituras confirmadas en una colección. */
    escriturasEn(nombre: string): Escritura[] {
      return commits.flat().filter((w) => w.col === nombre);
    },
    get transacciones() {
      return transacciones;
    },
    /** Lecturas facturables acumuladas (ver cabecera). */
    get lecturas() {
      return lecturas;
    },
    reiniciarLecturas() {
      lecturas = 0;
    },
    /** Desde ahora, toda lectura sobre `nombre` lanza (simula una fuente caída). */
    fallarConsultasEn(nombre: string) {
      colsCaidas.add(nombre);
    },
    /** La próxima `runTransaction` lanza `error` en vez de confirmar (simula contención o caída). */
    fallarProximoCommit(error: Error = new Error("ABORTED")) {
      fallarProximoCommit = error;
    },
  };
}

export type FirestoreMemoria = ReturnType<typeof crearFirestoreMemoria>;
