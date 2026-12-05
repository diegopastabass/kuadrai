// Hook PreToolUse de Claude Code: bloquea lectura/escritura de .env* y comandos
// prohibidos por AGENTS.md (push --force, --no-verify, deploys a producción).
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// La lógica vive en `revisar()` para poder testearla (guard.test.ts).

/** Devuelve el motivo del bloqueo o null si la llamada está permitida. */
export function revisar(t = {}) {
  const path = String(t.file_path ?? t.path ?? "");
  if (/(^|[\\/])\.env(\.(?!example$)[^\\/]*)?$/.test(path)) return "no se leen ni escriben archivos .env*";

  const sinHeredoc = String(t.command ?? "").replace(/<<-?\s*'?(\w+)'?[\s\S]*?\n\1\b/g, " ");
  const separar = (c) => c.split(/&&|\|\||[;|\n]/).map((s) => s.trim());
  // Quita variables de entorno al inicio, pnpm exec/dlx (con --filter, -C, -r…), npx y node_modules/.bin.
  const exe = (s) =>
    s
      .replace(/^(?:\w+=\S+\s+)*/, "")
      .replace(
        /^(?:pnpm(?:\s+(?:--filter[= ]\S+|-F\s+\S+|-C\s+\S+|--dir[= ]\S+|-r|--recursive|-w|--workspace-root))*\s+(?:exec|dlx)\s+|npx\s+)/,
        "",
      )
      .replace(/^\S*node_modules[\\/]\.bin[\\/]/, "");

  // Lectores de .env: con el contenido de las comillas a la vista (cat ".env" también cuenta).
  for (const parte of separar(sinHeredoc.replace(/["']/g, "")).map(exe)) {
    if (/^(cat|type|less|more|head|tail|grep|rg|sed|awk|Get-Content|gc|cp|mv|source|\.)\b.*(^|[\s\\/=])\.env(?!\.example)\b/.test(parte))
      return "no se leen archivos .env*";
  }

  // El resto, sin el texto entre comillas (mensajes de commit, etc.) para no bloquear menciones.
  const cmd = sinHeredoc.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
  for (const parte of separar(cmd).map(exe)) {
    if (/^git\s+push\b.*(--force|--force-with-lease|\s-\w*f\b|\s\+\S)/.test(parte)) return "git push --force (o refspec +rama) está prohibido";
    if (/^git\b.*\s--no-verify\b/.test(parte) || /^git\s+commit\b.*\s-[a-zA-Z]*n[a-zA-Z]*\b/.test(parte))
      return "no se desactivan hooks (--no-verify / -n)";
    if (/^git\s+reset\s+--hard\b/.test(parte)) return "git reset --hard requiere aprobación del líder";
    if (/(^|[\s\\/])firebase(\.cmd)?\s+(?:\S+\s+)*?(deploy\b|apphosting:rollouts:create)/.test(parte))
      return "los despliegues a producción requieren aprobación del líder";
  }
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  let raw = "";
  process.stdin
    .on("data", (d) => (raw += d))
    .on("end", () => {
      const motivo = revisar(JSON.parse(raw || "{}").tool_input ?? {});
      if (motivo) {
        process.stderr.write(`Bloqueado por AGENTS.md: ${motivo}\n`);
        process.exit(2);
      }
      process.exit(0);
    });
}
