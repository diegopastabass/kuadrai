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
| 2026-12-05 19:08 | T-01 | 440f2c6 | Fix CI: verify en Node 24 (rules-unit-testing 6 exige ≥ 24.12), build en Node 22; actions v5. Java 21 instalado en local | Tests de reglas 5/5 en local |
| 2026-12-05 19:10 | T-02 | 924490e | ADR-0007 costo mínimo con la prueba gratuita de GCP | — |
| 2026-12-05 19:15 | T-00 | 3c944a3 | `docs/setup-gcp.md`: guía para el integrante que toma la cuenta GCP | — |
| 2026-12-05 19:20 | T-04 (contrato) | 6b31bbb | Contratos Zod del dominio y nombres de colecciones en `packages/shared` | tests de esquemas |
| 2026-12-05 19:22 | T-04 (contrato) | 4822224 | Reglas de lectura por dueño para las 20 colecciones del dominio | 90 tests de reglas |
| 2026-12-05 19:30 | T-04 (contrato) | b3741e8 | Correcciones del security-auditor (PII sellada, montos enteros, url https) | auditor OK, CI verde |
| 2026-12-05 19:45 | T-07 (contrato) | d645e52 | Astryx 0.7.19 con tema kuadrAI (Gruvbox · Aqua), ADR-0006, `docs/design-system.md` | `docs/evidence/T-07-portada-*.jpg` |
| 2026-12-05 19:55 | W1 (contrato) | b06db5a | Paquete `@kuadrai/seed`, contrato `FieldSealer`/`KeyWrapper` en crypto, deps de auth en web (firebase, firebase-admin, server-only), fichas W1 | `pnpm verify` verde |
| 2026-12-05 20:05 | T-04 (contrato) | 28e115d | tipoCambio > 0; tests de reglas de listado por ownerUid | 111 tests de reglas |
| 2026-12-05 20:15 | Ronda 1 | e424733 | Hallazgos del verificador: hook guard (+refspec, -n, pnpm exec deploy, .env entre comillas) con 25 tests, permiso acotado, test de storage.rules, Dependabot (sin mayores de @types/node/TS), alias `prod` | 113 tests de reglas |
| 2026-12-05 20:30 | T-06 | ab4b474 | Envelope AES-256-GCM, blind index, auditoría encadenada; KEK de prueba solo en `/testing` con guard; `firmasIguales` estricta | auditor BLOQUEA → OK, 51 tests |
| 2026-12-05 20:30 | T-04 | afa465c | Seed determinista (4 usuarios, 79 docs, 16 colecciones), PII sellada, CLI solo emuladores | carga real ×2 en emuladores |
| 2026-12-05 20:30 | T-07 | f15cedb | Página `/estilo` + `components/brand`; contraste AA del botón primario (4,53:1) | `docs/evidence/T-07-estilo-*.jpg` |
| 2026-12-05 20:30 | T-05 | a3c78ae | Login, session cookie `__session`, `/api/session`, proxy y `/dashboard` | auditor OK, 46 tests |
| 2026-12-05 20:50 | T-05 | 1f5c994 | Hallazgos M1/M2/B1/B2 del auditor; E2E manual de login/logout con seed en emuladores | 66 tests web, login OK |
| 2026-12-05 22:50 | Diseño | 62a9bb1 | Prototipo de baja fidelidad (13 pantallas: Hoy, Modo cuadre, chat, honorarios, ejes del track) en `docs/prototipo/` | Revisado en navegador, sin errores de consola |
| 2026-12-05 21:20 | W2 (contrato) | (este) | Ports PaymentProvider/SiiConnector/OpenFinanceProvider, tablas retención/feriados/plazos, @kuadrai/integrations, sealer/auditoría/Firestore Admin en web, navegación, fichas W2 | `pnpm verify` verde |
| 2026-12-05 23:33 | Specs | (este) | SRS completo en `docs/specs/requerimientos.md`: 70 historias, 140 RF, RNF, SOLID, datos, interfaces, legal, trazabilidad de los 21 sub-ítems y 20 diagramas Mermaid | Diagramas validados con Mermaid 11, referencias HU↔RF verificadas |
| 2026-12-05 23:50 | W3 (contrato) | 1b37a9c | Tool registry con efectos read/write/external, allowlist por agente, nombres que mueven plata prohibidos, `verificarMandato` determinista | tests de agents |
| 2026-12-05 23:50 | CI | 1240260, 62290e5 | Override `@grpc/grpc-js` 1.14.7 (GHSA-m9gg-hp2v-232j); actions fijadas por SHA y gitleaks con checksum | CI run 36 verde |
| 2026-12-06 | T-40e | ae71f0a | Consentimiento open finance (mock SFA): verificador lee Firestore, revocar corta acceso, `un_uso` expira tras la primera lectura; índices de `consents` | auditor 7 hallazgos → corregidos, 26 tests |
| 2026-12-06 | Contratos | ca5b26b | `rutSealed`/`rutIndex` en TaxDocument; colección `rateLimits` (solo servidor) | `pnpm verify` verde |
| 2026-12-06 | T-16/17 | bb77393 | Acuerdos y registro de servicio; Zod strict, ids sin "/", texto sin control/bidi, BTE falla cerrado, rechazos auditados | auditor OK + observaciones, 50 tests |
| 2026-12-06 | T-08/09 | 9b89a48 | SII mock, importación RCV (defensa CSV con control/invisibles), `/documentos`, rate limit | auditor OK + observaciones, 52 tests |
| 2026-12-06 | T-10a/b | 28e4ace | Payku PayIn + webhook firmado por cobro, mock solo en emulador, cooldown + "Actualizar estado", reembolsos, rate limit | payments-risk y auditor BLOQUEA → OK, 114 tests |
| 2026-12-06 | Tests | a6a8383 | Firestore en memoria (transacciones, auditoría real), alias `@/`, cobertura v8 | 7 tests del doble |
| 2026-12-06 | Ronda 2 | 3673a5b…633ffd5 | Contratos (alertas, retención interna, razón social, mandato `suspendido`); T-05 `io()` en sesión; T-08/09 consentimiento SII + revocar/borrar; T-40e `un_uso` en transacción; T-10 backoff y tope; tests de servidor; wallet investigada | auditor OK (2 medias corregidas), `pnpm verify` verde: 772 unit + 118 reglas |
| 2026-12-06 | T-41 | e673fee | Razón social por RUT solo con datos propios + validación (módulo 11, confianza, avisos), confirmación con RUT sellado; `/boletas/nueva` | auditor OK, 61 tests, E2E en navegador con seed |
| 2026-12-06 00:27 | Marca | f0e434f | Logos animados (concepto 2 "match" y 3 "sellado", claro/oscuro/auto) en `brand/anim/`, documentados en `brand/README.md` y la skill `marca-kuadrai` | Revisado en navegador |
| 2026-12-06 | T-42 | (este) | Compras sospechosas con retención interna: detector puro (mediana, 5×/3× con novedad, piso $300.000), mandatos `suspendido` atómicos con varias alertas, exclusiones solo por datos estructurados (nunca por glosa), seed caso Paula; cierre de W2 con E2E manual completo | auditor OK; payments-risk BLOQUEA ×2 → OK; E2E "Fui yo" reactiva el mandato |
| 2026-12-06 | Marca | 64bb8ee | Logo animado "match" en inicio y login (sin título redundante), favicon "sellado" (cuadro 0 completo) | Revisado en navegador claro/oscuro |
| 2026-12-06 | T-25 | e15ec4f | Copiloto: calculadora bruto↔líquido exacta por año, quién retiene, bolsa de impuestos (meta, no mueve plata), calendario PPM/F29/Renta, CSV anual anti-inyección; texto de Renta sin prometer devolución | auditor OK; domain-cl-tax BLOQUEA → OK |
| 2026-12-06 | T-14 | e400976 | Motor de conciliación determinista; auto solo con cobro pagado ≤ $300.000 + referencia + monto; glosa como dato; aviso de tercero | auditor OK; payments-risk ALTA → OK |
| 2026-12-06 | T-40a | e286cc0 | Venta por chat (parser determinista) y fiado con link; idempotencia y reserva en transacción antes de Payku | auditor OK; payments-risk BLOQUEA → OK |
| 2026-12-06 | T-10c | cac06ef | Pagos preparados y mandatos JWS; una boleta respalda un cobro; revalidación antes de "Pagar en Payku"; pepper de demo rechazado en plataforma | auditor OK; payments-risk BLOQUEA → OK |
| 2026-12-06 | T-18/19 | d3d52ca | Confirmación por link de un solo uso y cruce de boleta (sin período, proyecto, BTE, tasa por año) | auditor OK; domain-cl-tax BLOQUEA → OK; `pnpm verify` 1331 + 118 |
| 2026-12-06 | ADR-0008 | (este) | PayOut de la wallet solo en sandbox con firma humana y datos bancarios AES-256-GCM; contratos `payoutAccounts`/`payouts`/`idempotency` (solo servidor) y `authTimeS` en la sesión | Decisión del líder |
| 2026-12-06 | Ronda 3 | 9f5e27d, d1469a0, (este) | Auditoría ronda 3: I-1 máximo diario $2.000.000 por destinatario en pagos preparados (falla cerrado, pago listo → pagado_por_usuario al pagarse); I-2 reglas de colecciones solo de servidor con get/list/set; fiado descuenta el link en creación; venta por chat no repite cobro con una reserva vencida; aviso de link activo en conciliación | payments-risk OK (4 hallazgos corregidos), security-review sin hallazgos, 1351 unit; reglas sin correr en local (sin Java) |
| 2026-12-06 | Equipo | (este) | Reparto en `AGENTS.md`: carril D (frontend, Diego) y carril B (lógica de negocio, Ricardo) en paralelo sobre `main`, con contrato primero y carpetas por dueño | Acordado con el equipo |
| 2026-12-06 | T-44a | b673f0c | Cuenta de cobro cifrada (AES-256-GCM, blind index, reautenticación, rechazo neutro) y contrato de wallet para frontend | auditor OK; payments-risk OK; 1351 + 118 |
| 2026-12-06 | T-44b | a9924f9 | Adaptador PayOut solo sandbox, mock, máquina de estados con reconsulta, webhook con HMAC propio; success cierra el charge PayIn | auditor OK; payments-risk BLOQUEA → OK; 1648 + 123 |
| 2026-12-06 | T-44c | 97b06a8 | Pagar con wallet: firma JWS 5 min de un solo uso, reautenticación, 5 verificaciones, titular = emisor, topes ($300.000 / $1.000.000 diario / primer payout $100.000 / 24 h), lock con `order` = ppId, alerta de pago doble | auditor OK; payments-risk OK; 1717 + 124 |
| 2026-12-06 | T-44a (UI) · Landing | ab4143c, 1cb0770 | Rediseño de `/cuenta-cobro` con Astryx (plantilla settings, vista previa de lo que ve la pyme, baja con confirmación) y landing pública en `/` con el concepto «la mesa de cuadre» | Seed en emuladores; claro, oscuro y móvil; `docs/evidence/T-44a-cuenta-cobro-*.jpg` y `landing-*.jpg`; 1648 unit |
| 2026-12-06 | Landing v2 · Login | 8dc71a3, b7321fe | Landing con logo animado (trazados oficiales), hovers con la línea de match, mesa de cuadre en vivo, artículos propios leídos en panel con fuente oficial, revelado al hacer scroll, cifras que cuentan y riel lateral con flechas; «Volver al inicio» en el login | Claro, oscuro, móvil sin desborde y escritorio ancho; `docs/evidence/landing-*` y `login-volver-inicio.jpg` |
| 2026-12-06 | T-44d | a575440 | Seguimiento de wallet: alerta de pago doble PayIn en la misma transacción (también a la pyme), link oculto y simulación bloqueada con payout activo, correo sintético a Payku, redacción en el envío, firma canónica | payments-risk + seguridad OK (4 bajos → T-44e); 1731 + 124 |
| 2026-12-06 | T-45 | e69249a | WhatsApp solo con mock (decisión del líder): puerto, mock firmado como Meta, adaptador Cloud API desactivado con guard, webhook HMAC, vinculación por código, venta por chat con botón de un solo uso, alerta `whatsapp_sospechoso`; contrato `lib/data/whatsapp/tipos.ts` + `docs/whatsapp-frontend.md` | auditor OK (condiciones antes del canal real); payments-risk OK; 1778 + 129 |
| 2026-12-06 | T-45b · T-44e | f9755f1 | Seguimiento: vinculación sin enumeración (respuesta única, cupo por número), descarte por antigüedad, redacción siempre, cobro WhatsApp marcado `pagadorEmailEsPropio`; payout fallido con mandato no vigente bloquea, cierre manual exige reconsulta si hay identificador | auditor OK; 1797 + 129. Antes del canal real: envío del código fuera de la respuesta (oráculo de tiempo), límite por IP en el webhook, TTL de `waEventos` |
| 2026-12-06 | T-46 | ae7431e | Boletas BHE del SII mock con `emisorRutIndex` desde el RUT sellado del perfil (falla cerrado si no calza); revocar la demo conserva boletas con acuerdo, cruce o pago preparado; `esRutValido("0-0")` ahora es falso; `pagadorEmailEsPropio` en vistas; tabla de ejes (Conciliación 🟨 sin "Modo cuadre") | auditor OK (M-1 corregido); 1885 + 129 |
| 2026-12-06 | T-48 | a812576 | Revisión crítica + ~350 tests: 4xx de PayOut con `status: success` → incierto (riesgo de pago doble); tope diario exige enteros > 0; detector y redacción de WhatsApp resisten dígitos Unicode, invisibles, rellenos Hangul, marcas y NFKC; matriz de 240 casos de payout | payments-risk OK; 2147 + 129 |
| 2026-12-06 | T-47 | fb8c09b | Entender tu plata: gastos por categoría con reglas propias (solo hash), cartola explicada (recurrentes, raros, glosas marcadas), deudas "me deben / debo"; consentimiento `open_finance` con finalidad `explicar`; sin LLM | auditor OK (Ley 21.131 solo facturas, glosas con tags, tope en tx corregidos) |
| 2026-12-06 | T-50 | e7434c6 | URLs de Payku: `urlreturn` → `/pago/exitoso` pública (el pagador ya no cae en el login); `/pago/rechazado`; notificación de panel sin `c`/`t` inerte (200 genérico sin leer el cuerpo); no-referrer/no-store en `/pago/*`; `docs/payku-urls.md` | auditor OK; 2367 + 130 |
| 2026-12-06 | T-49 | aca5026 | Base de deploy: `EnvKeyWrapper` (KEK en Secret Manager, ADR-0009), `apphosting.yaml` (min 0 / max 1, secretos por nombre, Payku sandbox), tope diario por día Santiago con índice, open finance mock solo con `KUADRAI_DEMO=1`, `docs/deploy.md` | auditor OK; payments-risk OK; 2412 + 130 |
| 2026-12-06 | T-52 | 4a29e89 | CI rojo desde T-48: JWS ficticio literal en un test (gitleaks `jwt`, se ignora la huella exacta y ahora se arma en runtime) y test de conciliación dependiente de la fecha | 2412 + 130 |
| 2026-12-06 | T-51 | 3f0240a | Seed remoto manual para el proyecto real: guard puro, misma KEK/peppers que App Hosting, verifica todo antes de escribir y aborta sin escribir; `--simular`; doc §10 | auditor OK; 2448 + 130 |
| 2026-12-06 | T-53 | 66e01e2 | Modo demo en la nube con `KUADRAI_DEMO=1`: "Simular pago" de cobros (solo sin token de Payku) y simulador de WhatsApp autenticado; webhook público de WhatsApp sigue cerrado; PayOut nunca mock en la nube | auditor OK; payments-risk BLOQUEA (PayOut mock sobre cobro sandbox) → OK; 2497 + 130 |
| 2026-12-06 | T-54 | dc3d8a4 | Auditoría de Inicio (40431d4, Camilo): alertas "por revisar" solo abiertas y pausa de pagos solo con retención activa; pagos "listos" con el criterio de /pagos; fiado sin dato si el saldo no es confiable; `limit()` en registros de honorarios y consentimientos; saneo único `limpiarNombreVisible` | auditor BLOQUEA (2 textos falsos) → OK |
| 2026-12-06 | T-55 | bc8fb08 | Registro de perfil del lado servidor (`lib/data/perfil`): RUT sellado con blind index y unicidad en `rutRegistrados`, roles freelancer/pyme por claims, límite de intentos, versión de privacidad fija; cerrado salvo emulador o `KUADRAI_REGISTRO_ABIERTO=1`; contrato en `docs/registro-frontend.md` | auditor OK con registro cerrado; bloquea abrirlo (RUT autodeclarado, límite por uid) |
| 2026-12-06 | T-56 | 53e62ef…d9caf6c | Deploy en Render + Firebase (ADR-0010): `RENDER` cuenta como nube en `enPlataforma` y en los guardas de packages; `/api/salud`; `render.yaml` (free, manual, Node 22, `KUADRAI_PROXY_HOPS=1`); plantilla de credenciales y `generar-secretos.ps1`; `docs/deploy-render.md`. Primer intento en Render falló por Node 26 y `yarn start` (servicio creado a mano) → `.node-version` y `pnpm start` | auditor OK (hops de Render a confirmar en el primer deploy); payments-risk OK; 2532 + 132 |
| 2026-12-06 | T-57 | fe4814b | Smoke E2E con Playwright (Edge del sistema, sin descargar navegadores), apuntable con `BASE_URL`: salud, login, Inicio, crear cobro, "Simular pago", conciliación y logout; `pnpm e2e` fuera de verify y CI; `docs/e2e.md` y capturas T-57 | 4/4 en verde contra emuladores |
| 2026-12-06 | T-58 | 930afc4 | Datos del comprobante de pago imprimible (`cobros/comprobante*.ts`): solo cobros propios con pago firme; wallet solo si motivo y payout success coinciden; avisa que no es boleta ni factura y marca SIMULADO en demo; contrato en `docs/comprobante-frontend.md` (página: carril D) | payments-risk BLOQUEA ×2 (pago en disputa, rótulo wallet, pago doble) → OK |
| 2026-12-06 | T-59 | 3d1d4e4 | Rendimiento de Inicio: `inicio/lecturas.ts` con count/select/tope, sin índices nuevos; ~2.212 → ~105 lecturas por render en una cuenta grande; pagos "preparados" con el criterio de /pagos; flags `parcial` para "200+" | auditor OK (pagos ya pagados por link contaban → corregido); E2E local verde |
| 2026-12-06 | T-60 | 883721d | Endurecimiento: `claveRegla` de expenseRules = HMAC con pepper de blind index sobre uid + glosa (v2; reglas v1 de demo se ignoran); payout `provider` (payku|mock) junto al identificador y reconsulta que falla cerrado si no calza (legados `mockpo_` por prefijo); comentarios de crypto al día (EnvKeyWrapper); test sin vars sin uso | security-auditor OK, payments-risk OK (sugerencias aplicadas); verify verde |
| 2026-12-06 | T-61 | 44eabb1 | Cobrar boleta: relectura (boleta, cobros, acuerdo) tras tomar la reserva; reserva con token y uid, liberación solo de la propia; con falla "proveedor" no se libera (posible link creado en Payku). | payments-risk OK; verify verde |
| 2026-12-06 | T-62 | 743e5fc | Lector XLSX de cartolas en tiempo lineal (indexOf en vez de regex de búsqueda libre; etiqueta sin cerrar o apertura > 1 KB → xlsx_invalido); topes 2 MB por entrada / 4 MB total; tests de XML malformado < 500 ms. Cierra el BLOQUEO de seguridad sobre T-13 | security-auditor OK (bench ~1,9 MB, todo lineal); verify verde |
| 2026-12-06 11:50 | T-13 (carril B) | 0008c47, f9873e5 | Importador de cartolas por archivo: lector CSV/texto (Banco de Chile "cartola emitida", BancoEstado, genérico) y XLSX propio sobre `node:zlib` (sin dependencias, sin DTD → sin XXE, tope de inflado contra bombas); anti-inyección CSV salvo montos válidos en columnas numéricas; glosa enmascarada y original/RUT sellados; consentimiento `cartola_subida` (otorgar, revocar y borrar lo no conciliado); ids deterministas `mva-…` (cartolas traslapadas no duplican); contrato en `lib/data/cartolas/tipos.ts` y vista en `lib/data/cuadre/` (sin índices nuevos). Nota: 0008c47 lo commiteó otra sesión a mitad de camino | 83 tests del lector + 19 de la acción + 11 de la vista; reglas 132/132 (emulador aislado); `docs/evidence/T-13-cartola-subida.jpg` |
| 2026-12-06 11:50 | T-15 (carriles D + B) | 970ff6f, 94524bd | "Modo cuadre" en `/conciliacion`: tres carriles (banco · prefacturas y cobros · facturas y boletas) con líneas de match (grosor = confianza, insignia, relación prefactura → factura), filas alineadas, panel con el porqué y Confirmar/Rechazar/Recordar regla (acciones existentes), subida de cartola y RCV con búsqueda automática. Seed: conciliaciones con id `rc-…` (las `rec-…` no se podían confirmar) y mes de Rodrigo completo | Recorrido en navegador con emuladores y seed: confirmar cose la línea; la cartola de demo importa 5, rechaza la fila `=HYPERLINK` y cuadra sola la prefactura del hotel; `docs/evidence/T-15-*.jpg`. `tests/e2e/cuadre.spec.ts` sin correr (este Mac no tiene Edge) |
| 2026-12-06 11:06 | Fix /confirmar | 6f2780e, 1b578ef | `await io()` antes de `Date.now()` en `obtenerConfirmacionPublica` (error en logs de Render) y hora con `hourCycle: "h23"` (error de hidratación "08:20" vs "08:20 a. m.") | Consola limpia en el navegador; tests de confirmaciones |
| 2026-12-06 13:00 | Flujo freelancer → pyme (cortes 3 y 5) | 303a33a…8a5bb2f | "Cobrar esta boleta" en `/honorarios/[id]`: con la boleta que calza crea el PayIn con origen `acuerdo` por el líquido/bruto (antes un ciclo nuevo se cortaba: no había cobro de acuerdo); reparte cobros por monto priorizando boletas que calzan, reserva `rateLimits/lock-boleta-<id>` contra doble clic, rechaza acuerdos borrador/cancelados. Compuerta de pagos acepta el host del checkout mock (`checkout.mock.kuadrai.test`, solo fuera de la nube): todo cobro nuevo del mock salía "sin link seguro". Abono demo `mvd-<cobro>` en `bankMovements` al simular un pago → el Modo cuadre lo cuadra al 100 % | Recorrido en local con emuladores (cobro → pyme lo ve con "Boleta calza" → simular pago → "1 se cuadró sola"); payments-risk OK y security-auditor OK con correcciones aplicadas; 2712 tests; build OK |

## Estado de la Fase 0

- [x] Leer README, documento de stack, skills, marco legal y problemática
- [x] `develop` no tiene commits fuera de `main` → nada que integrar (no se borró)
- [x] `git push` funciona
- [x] W0: investigación de Payku, SII/BHE y SFA (docs en `docs/`)
- [x] T-00 monorepo · T-01 CI · T-02 contrato de agentes
- [x] T-03 subagentes, skills propias y `.claude/settings.json`
- [~] **Proyecto Firebase real creado por otro integrante** (projectId `kuadrai`, alias `prod`). Falta: Blaze/App Hosting confirmados (guía en `docs/setup-gcp.md`). → deploy del hello world (criterio de salida de F0). Mientras tanto se avanza con W1 sobre emuladores
- [x] Java 21 en local (tests de reglas 5/5)


## Oleada W1 (integrada ✔; queda E2E automatizado con Playwright para W6)

Archivos compartidos (`packages/shared`, `firestore.rules`, `AGENTS.md`, `package.json`, `pnpm-lock.yaml`, `next.config.ts`, `layout.tsx`, `globals.css`) **solo los edita el líder**. Ningún subagente hace commit, push ni `pnpm add`.

### T-06 crypto/KMS — envelope + blind index + auditoría encadenada
- **Objetivo**: `seal/open` AES-256-GCM con DEK por registro envuelta por un `KeyWrapper`; `LocalKeyWrapper` (KEK de prueba, solo emuladores/tests); `blindIndex(valor, pepper)` HMAC-SHA256 hex; auditoría con hash encadenado (`hashEvento`, `verificarCadena`) sobre `AuditEvent`.
- **Allowlist**: `packages/crypto/src/**` excepto `sealer.ts` (contrato fijo).
- **Contratos**: `FieldSealer`, `KeyWrapper`, `aadPara` (`packages/crypto/src/sealer.ts`); `SealedBox`, `AuditEvent` (`packages/shared`).
- **Aceptación**: tests de round-trip, AAD distinta falla, tag/ct alterado falla, `kmsKeyVersion` guardada, DEK nunca en el box; la cadena de auditoría detecta alteración. Sin dependencias nuevas.

### T-04 seed sintético
- **Objetivo**: datos deterministas basados en `docs/problematica.md` (Camila, Rodrigo, Paula y freelancers), válidos contra los esquemas de `packages/shared`, con PII sellada vía un `FieldSealer` inyectado; carga en los emuladores de Auth (usuarios con custom claims de rol) y Firestore.
- **Allowlist**: `packages/seed/src/**`.
- **Contratos**: esquemas de `packages/shared`, `FieldSealer`/`aadPara` de `@kuadrai/crypto`.
- **Aceptación**: generador puro con tests (todo valida con Zod, RUT válidos y sintéticos, montos enteros, cero PII en claro); el CLI se niega a correr si no apunta a emuladores (`FIRESTORE_EMULATOR_HOST` y `FIREBASE_AUTH_EMULATOR_HOST`) o si el proyecto no empieza con `demo-`.

### T-05 auth y sesión
- **Objetivo**: login (email/contraseña contra el emulador de Auth; Google preparado), `POST/DELETE /api/session` (ID token → session cookie HttpOnly, Secure, SameSite=Lax, 5 días; logout con `revokeRefreshTokens`), `src/proxy.ts` que exige sesión en `(app)/*`, `/dashboard` protegido mínimo con el rol del usuario.
- **Allowlist**: `apps/web/src/proxy.ts`, `apps/web/src/lib/firebase/**`, `apps/web/src/lib/auth/**`, `apps/web/src/app/api/session/**`, `apps/web/src/app/(public)/login/**`, `apps/web/src/app/(app)/**`.
- **Contratos**: `RolSchema`; colección `users`; deps `firebase`, `firebase-admin`, `server-only` ya instaladas.
- **Aceptación**: tests unitarios de la lógica de sesión (cookie, verificación, roles); `/dashboard` sin cookie redirige a `/login`; sin leer `.env*` (config demo para emuladores). La CSP con nonce queda para una tarea posterior del líder.

### T-07 página de estilo
- **Objetivo**: `/estilo` con logo, paleta y tokens (claro/oscuro), tipografías, escala, colores de estado y componentes Astryx (botones, inputs, tarjetas, badges, tablas con `.k-num`), cumpliendo WCAG 2.1 AA.
- **Allowlist**: `apps/web/src/app/(public)/estilo/**`, `apps/web/src/components/brand/**`, `docs/evidence/T-07-estilo-*`.
- **Contratos**: tema kuadrAI, `docs/design-system.md`, skill `marca-kuadrai`, reglas de Astryx en `AGENTS.md`.
- **Aceptación**: build OK, sin colores en duro fuera de tokens, capturas claro/oscuro en `docs/evidence/`.


## Oleada W2 (cerrada ✔: integrada y recorrida E2E a mano en navegador con el seed)

**Contratos del líder**: ports `PaymentProvider`, `SiiConnector`, `OpenFinanceProvider` (`packages/shared/src/ports`); tablas `retencion`, `feriados`, `plazos` (`packages/shared/src/config`); paquete `@kuadrai/integrations` (una carpeta por adaptador); en web: `firestoreAdmin()`, `obtenerSealer()` / `pepperBlindIndex()` / `pepperTokens()` (`lib/crypto/sealer.ts`), `registrarEnTransaccion` / `registrarAuditoria` (`lib/audit/registrar.ts`), navegación de `(app)`.

**Convenciones para todas**: cada página, Server Action y route handler llama `requerirSesion()` (DAL); entradas con Zod; escribe solo el servidor con `firestoreAdmin()` en **transacción** junto a su evento de auditoría; PII sellada con `obtenerSealer().seal(x, aadPara(uid, "coleccion/id"))`; colecciones desde `COLLECTIONS`; UI con Astryx en español de Chile; montos enteros CLP con `formatearClp`.

### T-08/09 SII mock + documentos
- **Objetivo**: `MockSiiAdapter` (determinista, latencia y errores simulados), `RcvArchivoAdapter` (CSV subido por el usuario, columnas marcadas como no verificadas, sin XXE ni inyección CSV), `ProveedorAdapter` esqueleto con `TODO(legal)`; acción "Sincronizar (mock)" que guarda en `taxDocuments`/`obligations`; listado con filtros (tipo, dirección, fecha, estado de pago) y deudas/vencimientos.
- **Allowlist**: `packages/integrations/src/sii/**`, `apps/web/src/app/(app)/documentos/**`, `apps/web/src/lib/data/documentos/**`.
- **Aceptación**: tests del mock y del parser (incluye filas maliciosas), página con datos del seed, auditoría de la sincronización.

### T-10a/b Payku PayIn + webhook
- **Objetivo**: `PaykuAdapter` (solo `POST /api/transaction` y `GET /api/transaction/{id}`, Bearer público, timeout, `status: failed` con HTTP 200, `amount` string → entero) y `MockPaymentAdapter`; elegir por entorno (sin token → mock); crear cobro desde la UI (email del pagador sellado), mostrar link; webhook `/api/webhooks/payku` idempotente que **reconsulta** y usa `verificarPago` antes de marcar pagado, todo en transacción con auditoría.
- **Allowlist**: `packages/integrations/src/payku/**`, `apps/web/src/app/(app)/cobros/**`, `apps/web/src/app/api/webhooks/payku/**`, `apps/web/src/lib/data/cobros/**`.
- **Aceptación**: tests del adapter con `fetch` simulado (endpoints prohibidos imposibles), del webhook (repetido, monto distinto, referencia distinta, estado no success) y del flujo con mock.

### T-16/17 acuerdos y registro de servicio
- **Objetivo**: crear acuerdo freelancer ↔ cliente (tarifa por hora/día/proyecto, período, días hábiles, medio día, horas extra, `clienteRetiene` desde la contraparte) y registrar días/horas/hitos desde el celular, con reglas: dentro del período, hábiles según tabla de feriados, medio día solo si se permite, sin solapes incompatibles; cada cambio a auditoría; aviso discreto de posible relación laboral.
- **Allowlist**: `apps/web/src/app/(app)/honorarios/**`, `apps/web/src/lib/data/honorarios/**`.
- **Aceptación**: reglas puras con tests (feriados, fines de semana, medio día, solapes), UI móvil usable, datos del seed visibles.

### T-40e consentimiento de finanzas abiertas
- **Objetivo**: `MockOpenFinanceAdapter` (solo lectura, exige consentimiento vigente con alcance); flujo de consentimiento NCG 569 sin dark patterns (qué datos, para qué, cuánto tiempo, nada premarcado, "no" igual de visible); panel de consentimientos con estado; revocar en un clic corta acceso y borra lo traído; aviso "listo para el SFA (julio 2027), sandbox de la CMF".
- **Allowlist**: `packages/integrations/src/open-finance/**`, `apps/web/src/app/(app)/finanzas-abiertas/**`, `apps/web/src/lib/data/finanzas-abiertas/**`.
- **Aceptación**: tests del adapter (sin consentimiento, expirado, revocado, alcance) y de la lógica de vigencia; panel funcionando con el seed.

## Oleada W3 (integrada ✔: T-10c, T-14, T-18/19, T-25, T-40a)

**Contratos del líder**: tool registry con efectos y allowlist y `verificarMandato` (1b37a9c); `MandateSchema` con `suspendido` y retención interna (`hayRetencionActivaEnTransaccion`, T-42); `crearCobroInterno(uid, {monto, asunto, emailPagador, origen})` en `lib/data/cobros/crear.ts` (núcleo único para crear links de Payku); rutas protegidas `/pagos`, `/mandatos`, `/conciliacion`, `/copiloto`, `/ventas`, `/fiado` y navegación. `/confirmar/*` es pública (sin cuenta). Seed: solo lo edita T-10c; el resto pide al líder.

### T-10c pagos preparados + mandatos
- **Objetivo**: la pyme firma un mandato legible (operaciones, contrapartes, máximos, vigencia; JWS HS256 con subclave del pepper ligado a la sesión) y ve los cobros que le enviaron sus freelancers (cobros con `origen.tipo = "acuerdo"` de acuerdos con `clienteUid` = pyme) como **pagos preparados**: servicios confirmados, boleta que calza (`receipts.cruce`), riesgo OK (sin retención activa ni alerta), dentro del mandato y segunda aprobación/reautenticación sobre un umbral. Solo entonces muestra "Pagar en Payku" (abre el link del freelancer). kuadrAI nunca paga.
- **Allowlist**: `packages/agents/src/pagos/**`, `apps/web/src/lib/data/{pagos,mandatos}/**`, `apps/web/src/app/(app)/{pagos,mandatos}/**`, `packages/seed/src/**`.
- **Aceptación**: evaluador puro con tests (cada verificación bloquea por separado), `verificarMandato` en el servidor, transacción con `hayRetencionActivaEnTransaccion`, auditoría `pago.preparar`, pago bloqueado sin mandato en la demo.

### T-14 motor de conciliación
- **Objetivo**: motor determinista que cruza `bankMovements` con cobros, documentos y boletas (1:1, 1:N, N:1, parciales) con confianza 0–100 y justificación legible; ≥ 95 concilia solo, 60–94 propone, < 60 revisión manual; reglas aprendidas (`reconciliationRules`); la glosa es dato, nunca instrucción. Pantalla mínima `/conciliacion` (el "Modo cuadre" visual es W5).
- **Allowlist**: `packages/agents/src/conciliacion/**`, `apps/web/src/lib/data/conciliacion/**`, `apps/web/src/app/(app)/conciliacion/**`.
- **Aceptación**: tests del motor (referencia KUA en glosa, monto exacto, parciales, ambigüedad), confirmar/rechazar en transacción con auditoría.

### T-18/19 confirmación del cliente + cruce de boleta
- **Objetivo**: el freelancer envía los días registrados; el cliente confirma u objeta con un link de un solo uso, sin cuenta (`/confirmar/[token]`, token con hash en `confirmations`, expiración); al llegar la BHE se cruza con lo confirmado (días, monto, período) y se guarda `receipts.cruce` con la diferencia exacta; aviso de BTE si corresponde.
- **Allowlist**: `packages/agents/src/honorarios/**`, `apps/web/src/lib/data/{honorarios,confirmaciones}/**`, `apps/web/src/app/(app)/honorarios/**`, `apps/web/src/app/(public)/confirmar/**`.
- **Aceptación**: token de un uso con rate limit, confirmación parcial, cruce puro con tests (día de más, otro monto, otro período), auditoría.

### T-25 copiloto tributario
- **Objetivo**: calculadora bruto ↔ líquido ("necesito $500.000 líquidos"), quién retiene, bolsa de impuestos (`savingsGoals` automática), calendario (PPM, F29, renta) y resumen anual exportable (CSV); cada cálculo con fórmula y fuente; "revísalo con tu contador".
- **Allowlist**: `apps/web/src/app/(app)/copiloto/**`, `apps/web/src/lib/data/copiloto/**`.
- **Aceptación**: cálculo inverso exacto con redondeo al peso y tests por año (2026–2028), reutiliza la tabla de `packages/shared/src/config` y las funciones de Mis cuentas sin duplicarlas.

### T-40a venta por chat + fiado
- **Objetivo**: un mensaje tipo chat ("véndele 3 tortas a la Sra. Ana a $12.000 c/u") se interpreta con un parser determinista (sin LLM aún) → resumen para confirmar → `crearCobroInterno` con `origen.tipo = "venta_chat"`; libreta de fiado por cliente (`ledgers`) con tope, cargos y abonos, y link de Payku para abonar (`origen.tipo = "fiado"`); el saldo cuenta los cobros pagados.
- **Allowlist**: `packages/agents/src/cobro/**`, `apps/web/src/lib/data/{ventas,fiado}/**`, `apps/web/src/app/(app)/{ventas,fiado}/**`.
- **Aceptación**: parser con tests (cantidades, precios con punto, mensajes ambiguos o con instrucciones inyectadas → rechazo), tope de fiado, auditoría, sin enviar mensajes sin aprobación.

## Feedback del evento y auditoría externa (W2.5)

Pedidos de la organización: SII más simple para el prestador de servicios, "llamada a wallet", razón social por RUT al emitir boleta, y compras sospechosas con retención si el usuario no confirma que fue él.

### T-41 razón social por RUT ✔ (e673fee)
- Solo datos propios del usuario (contrapartes, RCV importado, documentos emitidos) + validación: módulo 11, sufijo legal, confianza y avisos (nombre de fantasía, dos razones sociales). Sin scraping; `FuenteOficialAdapter` con `TODO(legal)`. El usuario confirma siempre.

### T-42 compras sospechosas + retención interna ✔
- Detector puro en `packages/agents/src/riesgo` (mediana mensual, 5× o 3× con novedad, piso $300.000, alta desde 10×). Alerta abierta → mandatos `suspendido`, sin pagos preparados ni cobros automáticos; "Fui yo" / "No lo reconozco" + guía para bloquear con el banco. Seed: caso Paula (zapatos 50–100 mil/mes y un cargo de $2M).

### T-43 Mis cuentas ✔
- Vista simple: cuánto ganaste, cuánto te retuvieron, cuánto te deben, qué viene (F29/PPM, Operación Renta) y glosario. Aviso de que no es asesoría tributaria.

### Wallet de Payku: PayOut en sandbox (ADR-0008) ✔ backend
- Integrado: T-44a b673f0c, T-44b a9924f9, T-44c 97b06a8. Interfaz en carril D contra `lib/data/wallet/tipos.ts` y `docs/wallet-frontend.md`. Seguimiento T-44d en curso (alerta PayIn en la misma transacción, link oculto también para quien cobra, redacción en el envío, correo sintético).
- Por confirmar en sandbox: receta de `Sign`, forma de la respuesta del GET (`status` vs `data.status`) y si trae `amount`. `emisorRutIndex` lo escriben el seed y la sincronización del SII mock (T-46) si el perfil tiene `rutSealed`; falta un flujo de onboarding del RUT y un adaptador SII real que tome el emisor de la fuente (no del parámetro).
- La guía del sponsor (2026-12-05) pide PayIn y PayOut solo en sandbox. Decisión del líder: pagar con wallet (ideas 1, 2 y 4): "Pagar con wallet" en pagos preparados, cuenta de cobro que registra el receptor (AES-256-GCM, blind index, titular = emisor de la boleta) y firma humana de 5 min con reautenticación. Campos de Chile en `docs/payku-payout-cl.md` (firma `Sign` del payout por confirmar en sandbox).
- Fichas: **T-44a** cuenta de cobro cifrada (`lib/data/cuenta-cobro/**`, `app/(app)/cuenta-cobro/**`); **T-44b** adaptador PayOut sandbox + webhook (`packages/integrations/src/payku/payout*`, `app/api/payku/payout/**`); **T-44c** "Pagar con wallet" + firma humana (después de 44a/44b).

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
| `urlnotify` firmado por cobro (`?c&t`, HMAC con subclave de `KUADRAI_PEPPER_TOKENS`) para verificar origen | Auditoría T-10 (H1) | `lib/data/cobros/politica.ts` |
| Pagos demo (mock) solo en modo emulador; sin token en plataforma → error de configuración | payments-risk T-10 | `lib/data/cobros/politica.ts` |
| `contraparteNombre` del RCV queda en claro por ahora; el Guardián de privacidad debe seudonimizarlo antes de cualquier LLM | Auditoría T-08/09 (M2) | `schemas/sii.ts` |
| Compras sospechosas: **retención interna** (suspende mandatos y automatizaciones), nunca retener ni bloquear plata en el banco | Decisión del líder; regla de dinero 1 | `schemas/riesgo.ts` |
| Razón social: **datos propios + validación**, sin consulta pública del SII (captcha, sin scraping) | Decisión del líder; regla legal | `ports/razon-social-provider.ts` |
| Wallet de Payku: **investigar primero**; no se toca `/api/wallet*` hasta un ADR | Decisión del líder | `docs/payku-wallet.md` |
| Consentimiento SII (`sii_archivo`) por origen antes de importar; revocar borra lo importado aunque ya no esté vigente | Auditoría externa I-1 | `lib/data/documentos/consentimiento*.ts` |
| `io()` antes de `verifySessionCookie` (firebase-admin lee `Date.now`) | cacheComponents | `lib/auth/session.ts` |

## Riesgos abiertos
- Demo en Render sin tokens de Payku: `permitirHostMock` es false en la nube (por diseño), así que la pyme ve "link no seguro" en cobros mock y no puede "Pagar en Payku". Para la demo en la nube del flujo pyme hacen falta los tokens de Payku **sandbox** (checkout en des.payku.cl). En local funciona con el mock.
- "Cobrar esta boleta" asocia cobro ↔ boleta por monto (igual que `preparar.ts`). Mejor guardar `receiptId` en el cobro y asignar por id en ambos lados. Los rechazos se auditan sin tope de frecuencia (security-auditor, baja).
- UX del flujo: un acuerdo nuevo parte "Desde = hoy" y el calendario bloquea días futuros (sin salida si hoy es fin de semana); placeholders que parecen valores; fechas del DatePicker en inglés.
- Tope diario del wallet: `payouts where ownerUid limit 200` sin filtro de fecha; con 200+ payouts bloquea. Falta índice (ownerUid, creadoEn).
- Harness de Firestore en memoria sin contención: las carreras (reconsulta paralela, tope de reglas) no se prueban de verdad.
- T-47: la cartola mock es la misma para cualquier usuario (solo demo; en producción debe fallar o avisar); huella de glosa en `expenseRules` es sha256 sin pepper (pasar a HMAC); dedupe de BHE lee hasta 1000 receipts.
- Deploy (T-56, ADR-0010): la web va a **Render** y Firebase queda para Auth y Firestore. Código y plantillas listos (`render.yaml`, `deploy/render/`, `docs/deploy-render.md`); falta juntar las credenciales (config web, cuenta de servicio `kuadrai-render`, KEK/peppers, tokens Payku sandbox), crear el Blueprint en Render y la aprobación del líder. `docs/deploy.md` (App Hosting) queda como plan B. Con tokens de Payku sandbox no aparece "Simular pago" (se paga con tarjeta de prueba); antes de encender WhatsApp real, purgar `waVinculos`.
- La skill frontend-slides trae scripts de terceros (`deploy.sh`, `export-pdf.sh`, `extract-pptx.py`): confirmar origen antes de ejecutarlos.

- `server-only` aún no protege `@kuadrai/crypto` ni `@kuadrai/integrations` (hallazgo 6 de T-06 y punto 7 de T-10): requiere la dependencia y un mock en Vitest.
- E2E manual completo de W2 y W2.5 (cobros, documentos, finanzas, honorarios, alertas, boletas, Mis cuentas); falta automatizarlo con Playwright (W6).
- `t` del webhook viaja en query (queda en logs de acceso); sin expiración. Restringir acceso a logs.
- Cobros con `reconsultaPendiente` dependen del botón "Actualizar estado": falta un job programado de reconsulta (payments-risk T-10, media).
- Revocar el consentimiento SII no es atómico en conjunto (revoca y luego borra en lotes); si falla a medias, la UI ofrece "Borrar lo importado".
- Sin tope de escritura para auditar rechazos del SII ni para `verMisDatos` (auditoría ronda 2, baja).
- Lo importado del SII sigue guardado cuando el consentimiento vence por fecha: definir job de retención o ADR.
- Retención interna: T-10c ya llama a `hayRetencionActivaEnTransaccion`; "Fui yo" y levantar retención no piden reautenticación (ya existe `reautenticacionReciente`).
- Mis cuentas: lo retenido se imputa primero a cotizaciones previsionales (Ley 21.133); confirmar en sii.cl la imputación y exenciones de la Operación Renta 2027 y las columnas de retención del informe de BHE.
- Seed sin consentimiento open_finance completo; alertas del seed dependen de que el análisis corra < 28 días después de cargarlo.
- Seed: RUT en rangos 33M/99M sin garantía formal de ser ficticios; la diferencia del caso Rodrigo se modela como IVA retenido (validar con carril B).
- Colecciones sin seed: preparedPayments, negotiations, splits, runs, approvals, audit.

- Next.js 16.5 aún no figura como activo en App Hosting: se valida con el primer deploy.
- Columnas del CSV del RCV no verificadas: pedir un archivo real anonimizado antes del parser (T-08/RcvArchivoAdapter).
- Feriados 2026–2027 desde fuente secundaria: confirmar con BCN.
- Detector de compras sospechosas: el pago de la propia tarjeta y los traspasos propios alertan si superan el umbral (las exclusiones son solo por categoría estructurada). Con la ingesta real, guardar la procedencia de la categoría (un agregador puede derivarla de la glosa) y excluir `transferencia_propia` solo con RUT de destino del dueño. El primer flujo de agente o pago debe llamar a `hayRetencionActivaEnTransaccion`.
- Logos animados (1,7 s) contradicen la regla de 150–250 ms de `/estilo`: documentar la excepción de marca; verificar que volver a montar el `<img>` reinicie la animación.
- W3: `ReceiptSchema.cruce.estado` sin `revisar` (se guarda `no_calza`, seguro); conciliación suma lo aplicado con consulta de hasta 2000 (sin contador); fiado: abono en efectivo mientras se crea un link (ventana de ~10 s) puede sobrepagar; cobro pendiente confirmado a mano no pasa a `conciliado` cuando Payku lo marca pagado; token de `/confirmar` en la ruta (agregar exclusión de Cloud Logging en el deploy); rateLimits `pub-*` necesita política TTL.
- PayOut sandbox: Payku no documenta idempotencia ni firma del webhook; la firma `Sign` del payout es inferida; saldo del sandbox desconocido.
- Inicio (T-59): las combinaciones `ownerUid` + `estado in` (+ `origen.tipo`) con `count()` asumen merge de índices de un campo: confirmar en Firestore real tras el deploy (si fallan, la cifra sale "sin dato"). La página aún no muestra los flags `parcial` ("200+") ni el texto "pagos preparados" en la línea de "Sin alertas…" (carril D).
- Registro (T-55): no abrir a desconocidos hasta tener `rutVerificado` con verificación manual y canal de disputa, límite global o por IP + App Check + correo verificado, texto de privacidad revisado, y liberar `rutRegistrados` en la cancelación ARCO. Si el formulario tarda más de 5 min, /api/session pide volver a entrar.
- Modo cuadre (T-13/T-15): encabezados de cartola `[NO VERIFICADO]` salvo Banco de Chile y BancoEstado (observados en un proyecto previo); el saldo que no cuadra solo avisa. Al resembrar los emuladores quedan las conciliaciones viejas `rec-…` (borrarlas). Correr `pnpm e2e tests/e2e/cuadre.spec.ts` donde haya Edge.
