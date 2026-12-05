# PROGRESS — bitácora de kuadrAI

> Principal evidencia de progreso (sin PRs). Una fila por push: hora, tarea, commit, logro, evidencia.

## Bitácora

| Hora (CLT) | Tarea | Commit | Qué se logró | Evidencia |
|---|---|---|---|---|
| 2026-12-05 18:47 | T-00 | 147a053 | Prompt v5 en `docs/prompt-claude-code.md` | — |
| 2026-12-05 18:58 | T-00 | c16bf2e | Monorepo pnpm, Next 16.5, packages, Firebase (emuladores, reglas deny-by-default + tests), `pnpm verify`, ADR-0001 | `pnpm verify` verde, `pnpm build` OK |
| 2026-12-05 18:59 | T-01 | ee3dae3 | CI (verify + build, gitleaks, Semgrep, audit), pre-commit gitleaks, Dependabot | `pnpm audit`: 0 vulnerabilidades |
| 2026-12-05 19:00 | T-02 | e0114ea | `AGENTS.md`, `CLAUDE.md`, `.kiro/steering`, `docs/payku.md`, `docs/tributario-cl.md`, `docs/open-finance.md` | — |
| 2026-12-05 19:04 | T-03 | 15d1d83 | 8 subagentes, skills mover-plata-cl / payku-integracion / tributario-cl, settings con hooks (guard + lint) | 12 casos del hook guard en verde |
| 2026-12-05 19:08 | T-01 | (este) | Fix CI: verify en Node 24 (rules-unit-testing 6 exige ≥ 24.12), build en Node 22; actions v5. Java 21 instalado en local | Tests de reglas 5/5 en local |

## Estado de la Fase 0

- [x] Leer README, documento de stack, skills, marco legal y problemática
- [x] `develop` no tiene commits fuera de `main` → nada que integrar (no se borró)
- [x] `git push` funciona
- [x] W0: investigación de Payku, SII/BHE y SFA (docs en `docs/`)
- [x] T-00 monorepo · T-01 CI · T-02 contrato de agentes
- [x] T-03 subagentes, skills propias y `.claude/settings.json`
- [ ] **Pendiente, asignado a otro integrante**: cuenta GCP con prueba gratuita + proyecto Firebase en Blaze + backend de App Hosting (guía en `docs/setup-gcp.md`). → deploy del hello world (criterio de salida de F0). Mientras tanto se avanza con W1 sobre emuladores
- [x] Java 21 en local (tests de reglas 5/5)

## Decisiones y desvíos

| Decisión | Motivo | Dónde |
|---|---|---|
| TypeScript 5.9 en vez de 7.x | Evitar el compilador nativo nuevo con Next 16.5 | ADR-0001 |
| Emuladores con proyecto `demo-kuadrai` | Corren sin proyecto real ni credenciales | `.firebaserc` |
| `verify` omite tests de reglas si no hay Java en local; en CI son obligatorios | No bloquear al equipo; CI garantiza | `harness/scripts/verify.sh` |
| Línea 17 del prompt ("pagos desde la wallet de Payku") contradice §6.0 y `cumplimiento-cl` → **manda §6.0**: solo PayIn, sin payouts | Regla legal 1 (no tocar la plata) | `AGENTS.md`, `docs/payku.md` |
| SFA: vigencia **julio 2027**; el nombre "ATENA" no se pudo verificar → en UI/pitch decir "sandbox de la CMF" | Investigación W0 sobre NCG 569 | `docs/open-finance.md` |
| Firebase en **Blaze con la prueba gratuita de GCP**; ante cualquier pago, alternativa más barata | Decisión del líder; Spark no soporta App Hosting/Functions/KMS | ADR-0007 |
| Webhook de Payku sin firma documentada → siempre reconsultar estado | Spec OpenAPI | `docs/payku.md` |

## Riesgos abiertos

- Next.js 16.5 aún no figura como activo en App Hosting: se valida con el primer deploy.
- Columnas del CSV del RCV no verificadas: pedir un archivo real anonimizado antes del parser (T-08/RcvArchivoAdapter).
- Feriados 2026–2027 desde fuente secundaria: confirmar con BCN.
