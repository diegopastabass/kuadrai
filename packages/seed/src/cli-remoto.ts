/**
 * CLI del seed REMOTO (T-51): `pnpm --filter @kuadrai/seed seed:remoto -- --proyecto kuadrai --confirmo-proyecto-real kuadrai [--simular]`.
 *
 * Carga los mismos datos 100 % sintéticos del seed de emuladores en el proyecto real de la demo.
 * Lo corre A MANO una persona con credenciales de GCP (ADC: `gcloud auth application-default login`).
 * Requiere la KEK y los peppers de App Hosting en la sesión (docs/deploy.md, "Cargar datos de demo").
 * Imprime solo conteos y rutas sintéticas en caso de conflicto: nunca secretos, contraseñas ni datos.
 */
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { cargarSeedRemoto, ConflictoSeedRemotoError } from "./cargar";
import { generarSeed } from "./generar";
import { crearSealerRemoto, validarEntornoRemoto } from "./guard-remoto";

async function main(): Promise<number> {
  const entorno = validarEntornoRemoto(process.argv.slice(2), process.env);
  if (!entorno.ok) {
    console.error("Seed remoto abortado: revisa la configuración (docs/deploy.md, \"Cargar datos de demo\").");
    for (const e of entorno.errores) console.error(`  - ${e}`);
    return 1;
  }
  const { projectId, simular, peppers, password } = entorno.config;

  const app = initializeApp({ projectId, credential: applicationDefault() }, "kuadrai-seed-remoto");
  const seed = await generarSeed({ sealer: crearSealerRemoto(process.env), ahora: Date.now(), peppers });
  const resultado = await cargarSeedRemoto(seed, { auth: getAuth(app), firestore: getFirestore(app) }, { password, simular });

  console.log(simular ? `Simulación en ${projectId}: no se escribió nada.` : `Seed de demo cargado en ${projectId}.`);
  const verbo = simular ? "se crearían" : "creados";
  const verbo2 = simular ? "se actualizarían" : "actualizados";
  console.log(`Usuarios: ${resultado.usuarios.creados} ${verbo}, ${resultado.usuarios.actualizados} ${verbo2}.`);
  console.log(`Documentos: ${resultado.documentos.nuevos} nuevos, ${resultado.documentos.sobrescritos} sobrescritos (del seed).`);
  for (const [coleccion, n] of Object.entries(resultado.documentos.porColeccion).sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`  ${coleccion}: ${n}`);
  }
  return 0;
}

main().then(
  (codigo) => {
    process.exitCode = codigo;
  },
  (e: unknown) => {
    if (e instanceof ConflictoSeedRemotoError) {
      console.error(e.message);
      for (const c of e.conflictos) console.error(`  - ${c}`);
    } else {
      // Sin datos ni secretos en el log: solo el tipo y el mensaje del error.
      console.error("Seed remoto falló:", e instanceof Error ? `${e.name}: ${e.message}` : "error desconocido");
    }
    process.exitCode = 1;
  },
);
