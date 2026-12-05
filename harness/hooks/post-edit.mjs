// Hook PostToolUse: lint del archivo recién editado (el typecheck completo va en pnpm verify).
import { spawnSync } from "node:child_process";
import { relative } from "node:path";

let raw = "";
process.stdin.on("data", (d) => (raw += d)).on("end", () => {
  const file = JSON.parse(raw || "{}").tool_input?.file_path;
  if (!file || !/\.(ts|tsx|mjs|js)$/.test(file) || /node_modules/.test(file)) process.exit(0);
  const rel = relative(process.cwd(), file).replace(/\\/g, "/");
  if (rel.startsWith("..") || /^[A-Za-z]:/.test(rel)) process.exit(0); // fuera del repo
  const inWeb = rel.startsWith("apps/web/");
  const r = spawnSync("pnpm", inWeb ? ["--filter", "web", "exec", "eslint", rel.slice("apps/web/".length)] : ["exec", "eslint", rel], {
    encoding: "utf8",
    shell: true,
  });
  if (r.status !== 0) {
    process.stderr.write(`ESLint encontró problemas en ${rel}:\n${r.stdout}${r.stderr}`);
    process.exit(2);
  }
  process.exit(0);
});
