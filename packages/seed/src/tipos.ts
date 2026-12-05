import type { CollectionName, Rol } from "@kuadrai/shared";

/** Usuario sintético del emulador de Auth (custom claims `{ roles }`). */
export interface SeedUsuario {
  uid: string;
  email: string;
  nombreVisible: string;
  roles: Rol[];
}

/** Documento ya validado con su esquema Zod, listo para escribirse en `coleccion/id`. */
export interface SeedDoc {
  coleccion: CollectionName;
  id: string;
  ownerUid: string;
  data: Record<string, unknown>;
}

export interface Seed {
  usuarios: SeedUsuario[];
  documentos: SeedDoc[];
}

/** Conteo de documentos por colección (lo único que imprime el CLI). */
export function conteosPorColeccion(seed: Seed): Record<string, number> {
  const conteos: Record<string, number> = {};
  for (const d of seed.documentos) conteos[d.coleccion] = (conteos[d.coleccion] ?? 0) + 1;
  return conteos;
}
