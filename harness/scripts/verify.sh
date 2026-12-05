#!/usr/bin/env bash
# Único comando de verdad del harness (docs/specs/mvp/design.md):
# typecheck + lint + tests unitarios + tests de Security Rules en emulador + evals smoke.
set -euo pipefail
cd "$(dirname "$0")/../.."

step() { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }

step "typecheck"; pnpm -r typecheck
step "lint";      pnpm -r lint
step "tests unitarios"; pnpm exec vitest run

step "tests de Security Rules (emulador)"
# Respaldo: si el PATH aún no tiene java (recién instalado), usa JAVA_HOME.
if ! command -v java >/dev/null 2>&1 && [ -n "${JAVA_HOME:-}" ] && [ -x "${JAVA_HOME}/bin/java" ]; then
  export PATH="${JAVA_HOME}/bin:$PATH"
fi
if command -v java >/dev/null 2>&1; then
  pnpm test:rules
elif [ "${CI:-}" = "true" ]; then
  echo "✖ Java no está disponible en CI: el emulador de Firestore lo necesita." >&2; exit 1
else
  echo "⚠ Java no está instalado: se omiten los tests de reglas en local (en CI son obligatorios)." >&2
  echo "  Instala un JDK 21 (p. ej. 'winget install Microsoft.OpenJDK.21') para correrlos." >&2
fi

step "evals smoke"
if [ -n "$(ls harness/evals/*.ts 2>/dev/null || true)" ]; then pnpm exec vitest run harness/evals; else echo "(aún no hay evals; se agregan en F5)"; fi

printf '\n\033[1;32m✔ verify en verde\033[0m\n'
