// Hook PreToolUse de Claude Code: bloquea lectura/escritura de .env* y comandos
// prohibidos por AGENTS.md (push --force, --no-verify, deploys a producción).
let raw = "";
process.stdin.on("data", (d) => (raw += d)).on("end", () => {
  const input = JSON.parse(raw || "{}");
  const t = input.tool_input ?? {};
  const deny = (reason) => {
    process.stderr.write(`Bloqueado por AGENTS.md: ${reason}\n`);
    process.exit(2);
  };
  const path = String(t.file_path ?? t.path ?? "");
  if (/(^|[\\/])\.env(\.(?!example$)[^\\/]*)?$/.test(path)) deny("no se leen ni escriben archivos .env*");
  // Se quitan los textos entre comillas y heredocs (mensajes de commit, etc.)
  // y se revisa cada comando de la línea por separado, para no bloquear menciones.
  const cmd = String(t.command ?? "")
    .replace(/<<-?\s*'?(\w+)'?[\s\S]*?\n\1\b/g, " ")
    .replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
  const partes = cmd.split(/&&|\|\||[;|\n]/).map((s) => s.trim());
  const exe = (s) => s.replace(/^(?:\w+=\S+\s+)*(?:pnpm\s+exec\s+|npx\s+|pnpm\s+dlx\s+)?/, "");
  for (const parte of partes.map(exe)) {
    if (/^(cat|type|less|more|head|tail|grep|rg|sed|awk|Get-Content|cp|mv|source|\.)\b.*\.env(?!\.example)\b/.test(parte)) deny("no se leen archivos .env*");
    if (/^git\s+push\b.*(--force|\s-f\b|--force-with-lease)/.test(parte)) deny("git push --force está prohibido");
    if (/^git\b.*\s--no-verify\b/.test(parte)) deny("no se desactivan hooks (--no-verify)");
    if (/^git\s+reset\s+--hard\b/.test(parte)) deny("git reset --hard requiere aprobación del líder");
    if (/^firebase\s+(deploy\b|apphosting:rollouts:create)/.test(parte)) deny("los despliegues a producción requieren aprobación del líder");
  }
  process.exit(0);
});
