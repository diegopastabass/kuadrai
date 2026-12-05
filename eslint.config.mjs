// ESLint para packages/* y functions (apps/web tiene su propia config de Next).
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/lib/**", "**/dist/**", "apps/**"] },
  ...tseslint.configs.recommended,
  {
    // Regla de dependencias del documento de stack: el núcleo de agentes no
    // importa Next ni Firebase, solo sus ports.
    files: ["packages/agents/**/*.ts", "packages/shared/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["next", "next/*", "firebase", "firebase/*", "firebase-admin", "firebase-admin/*", "@google-cloud/*", "@kuadrai/crypto/testing"] }],
    },
  },
  {
    // La KEK de prueba (LocalKeyWrapper) nunca llega a código desplegable (auditoría T-06).
    // Ojo: en flat config un bloque posterior reemplaza la regla completa para los mismos archivos;
    // packages/agents y shared la tienen en su propia lista de arriba.
    files: ["functions/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["@kuadrai/crypto/testing"], message: "Solo tests, seed y emuladores." }] }],
    },
  },
);
