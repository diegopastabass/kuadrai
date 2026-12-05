/**
 * CLI del seed: `pnpm --filter @kuadrai/seed seed`.
 * Solo corre contra los emuladores de un proyecto `demo-*`. Imprime conteos, nunca datos.
 */
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { cargarSeed } from "./cargar";
import { generarSeed } from "./generar";
import { validarEntornoEmulador } from "./guard";
import { crearSealer } from "@kuadrai/crypto";
import { kekDePrueba, LocalKeyWrapper } from "@kuadrai/crypto/testing";

/**
 * Sealer de emuladores: KEK de prueba pública (`@kuadrai/crypto/testing`). El
 * constructor de LocalKeyWrapper exige FIRESTORE_EMULATOR_HOST, que el guard ya validó.
 */
function crearSealerDemo() {
  return crearSealer(new LocalKeyWrapper(kekDePrueba()));
}

async function main(): Promise<number> {
  const entorno = validarEntornoEmulador(process.env);
  if (!entorno.ok) {
    console.error("Seed abortado: solo se carga en los emuladores de Firebase con un proyecto demo-*.");
    for (const e of entorno.errores) console.error(`  - ${e}`);
    console.error("Levanta `pnpm emulators` y exporta FIRESTORE_EMULATOR_HOST y FIREBASE_AUTH_EMULATOR_HOST.");
    return 1;
  }

  const app = initializeApp({ projectId: entorno.projectId }, "kuadrai-seed");
  const seed = await generarSeed({ sealer: crearSealerDemo(), ahora: Date.now() });
  const resultado = await cargarSeed(seed, { auth: getAuth(app), firestore: getFirestore(app) });

  console.log(`Seed cargado en ${entorno.projectId} (emuladores).`);
  console.log(`Usuarios: ${resultado.usuarios.creados} creados, ${resultado.usuarios.actualizados} actualizados.`);
  for (const [coleccion, n] of Object.entries(resultado.documentos).sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`  ${coleccion}: ${n}`);
  }
  return 0;
}

main().then(
  (codigo) => {
    process.exitCode = codigo;
  },
  (e: unknown) => {
    // Sin datos del seed en el log: solo el tipo y el mensaje del error.
    console.error("Seed falló:", e instanceof Error ? `${e.name}: ${e.message}` : "error desconocido");
    process.exitCode = 1;
  },
);
