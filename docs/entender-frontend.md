# Entender mi plata: trabajo de frontend (T-47)

Guía para quien hace la interfaz de `/entender` (épica E-10, eje "Entender tu
propia plata": Gastos, Lectura de cartolas y Deudas). La lógica ya está en
`apps/web/src/lib/data/entender/`. Esta guía fija el contrato. **No cambies
las firmas**: si necesitas otra cosa, pídesela a B.

Reglas que la interfaz no puede romper:

- **No es asesoría.** Cada pestaña muestra el aviso que viene en la respuesta
  (`avisos`, `aviso`) o `AVISO_NO_ASESORIA`. Nada de "te recomendamos
  invertir", ni de productos financieros. Donde hay impuestos u honorarios, el
  texto ya trae "revísalo con tu contador": no lo quites.
- **Sin consentimiento no hay cartola.** Gastos y Cartola necesitan un permiso
  vigente de finanzas abiertas con la finalidad "Explicarte en qué se te va la
  plata". Si no lo hay, la acción devuelve `codigo: "sin_consentimiento"` y la
  interfaz manda a `enlace` (`/finanzas-abiertas`). No escondas el motivo: usa
  `mensaje` (viene de `TEXTOS_SIN_CONSENTIMIENTO`).
- **Leer la cartola es un acceso auditado.** `verMisGastos` y `verMiCartola`
  se llaman cuando la persona lo pide (botón "Ver mis gastos" o al abrir la
  pestaña), **no** en cada render ni en bucle. Hay un límite de 30 lecturas por
  hora (`codigo: "limite"`).
- **Las glosas son texto del banco, no confiable.** Se muestran como texto
  plano (React ya escapa). Nunca `dangerouslySetInnerHTML`, nunca como link.
  Si `glosaSospechosa` es `true`, se muestra la etiqueta "Texto raro" con ícono.
  La interfaz no ejecuta nada que diga una glosa.
- **Un movimiento raro es una señal, no una acusación.** Títulos como
  "¿Cobro repetido?" o "Monto fuera de lo normal". Nada de "fraude" ni "estafa".
- **Montos en CLP enteros**, con `k-num` o `<Text hasTabularNumbers>`. Formato
  `$12.345` (`Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" })`).
  Negativos con signo y etiqueta ("Salió"), no solo en rojo.
- **Demo.** Mientras el proveedor sea el mock, mostrar `AVISO_DEMO` (ya viene
  dentro de `avisos`/`aviso`). Decir "listo para el SFA"; no afirmar conexión
  real con un banco.

## Archivos

| Archivo | Para qué |
|---|---|
| `lib/data/entender/tipos.ts` | Tipos de vista, códigos de error y textos. Seguro para el cliente. |
| `lib/data/entender/acciones.ts` | Server Actions: `verMisGastos`, `verMiCartola`, `corregirCategoria`. |
| `lib/data/entender/consultas.ts` | `obtenerMisDeudas(uid)` para el Server Component (no necesita consentimiento). |

## Pantalla `/entender`

Una página con tres pestañas (`ETIQUETAS_PESTANA`): **Gastos**, **Cartola** y
**Deudas**. Agregar la entrada "Entender mi plata" en `navegacion.tsx`.
Pestaña inicial sugerida: Deudas (no necesita permiso). Si la persona no ha
dado permiso, Gastos y Cartola muestran una tarjeta con `mensaje` y el botón
"Dar permiso" hacia `enlace`, con el mismo peso visual que "Ahora no".

### Gastos: `verMisGastos({ mes? })` → `ResultadoGastos`

- `mes`: uno de `mesesDisponibles` ("YYYY-MM"). Por defecto, el último mes
  completo. Selector de mes con esos valores; si `mesEnCurso`, decir "va hasta hoy".
- Encabezado: `frase` (ya trae las cifras) y `masCrecio.frase` destacada.
- Tabla de `categorias` (filas, no tarjetas): etiqueta, `total`,
  `totalMesAnterior`, `diferencia` con flecha y texto ("subió"/"bajó"),
  `variacionPct` (`null` = "sin datos del mes anterior"; no mostrar "∞").
  Un gráfico es opcional; si se usa, sus cifras deben ser estas mismas y tener
  la tabla como alternativa accesible.
- `otros.cantidad > 0`: aviso "Tienes N movimientos sin categoría" que lleva
  a la lista filtrada por `esOtros`.
- Lista de `movimientos`: fecha, glosa, monto, categoría con su confianza
  (`ETIQUETAS_CONFIANZA`: "Seguro", "Probable", "Por revisar").
- **Corregir categoría**: en cada movimiento, "Cambiar categoría" abre un
  selector con `CATEGORIAS_PARA_CARGO` (monto < 0) o `CATEGORIAS_PARA_ABONO`
  (monto > 0), con sus `ETIQUETAS_CATEGORIA` (todo en `tipos.ts`). Llama
  `corregirCategoria({ claveRegla, categoria })` con la `claveRegla` del
  movimiento. Se aplica a todos los movimientos con esa glosa desde la próxima
  lectura; después de `ok`, volver a llamar `verMisGastos`.
- `fuente`: "Datos de Banco Demo (mock), permiso vigente hasta dd-mm-aaaa".
  Si `fuente.consumido`, avisar que el permiso de un solo uso ya se usó.

### Cartola: `verMiCartola({ mes? })` → `ResultadoCartola`

- Mostrar `fichas` en orden, como tarjetas cortas (RF-AGE-09): `titulo`,
  `detalle` y, si hay, `monto`. Tipos: `saldo`, `grandes`, `recurrente`, `raro`,
  `glosa_marcada` y `vacia`. Cada tipo con su ícono y etiqueta.
- `accion` sugiere el botón, que nunca paga ni transfiere:
  `revisar_movimiento` (abre el detalle del movimiento), `revisar_suscripcion`
  ("Revisar si lo sigo usando") y `corregir_categoria`.
- `saldoInicial` y `saldoFinal` son `null` si el permiso no incluye saldos:
  mostrar "Sin saldo (no diste permiso para ver saldos)".
- Al pie, `aviso`.

### Deudas: `obtenerMisDeudas(uid)` → `VistaDeudas`

- Dos grupos con su total: **Me deben** (`meDeben`) y **Debo** (`debo`).
  `sinMonto` = ítems con "monto por confirmar".
- Cada ítem: `titulo`, `detalle`, `monto` (o "Por confirmar"), `vencimiento`
  (o "Sin fecha"; si `vencimientoEstimado`, "aprox."), estado con ícono y
  texto ("Vencida", "Por vencer", "Sin fecha") y la fuente como link
  (`fuente.etiqueta` → `fuente.ruta`).
- `demo: true` → etiqueta "Demo".
- `truncado` → "Puede faltar algo: tienes muchos registros".
- Al pie, `avisos`.

## Accesibilidad

- Pestañas con el componente de Astryx (roles `tablist`/`tab`, teclado).
- Estados siempre con ícono **y** texto, no solo color.
- Montos con su signo y una etiqueta legible por lectores de pantalla
  ("salió $12.345").
- Las fichas son una lista (`List`/`Item`), con el título como encabezado.
- Errores en una región `aria-live="polite"`.

## Datos de la demo

Con el seed (`pnpm --filter @kuadrai/seed seed`, contra los emuladores), Camila (`seed-camila`) ya tiene el permiso de finanzas
abiertas para explicar. El mock entrega dos meses completos más el mes en
curso: el mes pasado crecen los insumos (temporada de fin de año), hay una
suscripción que cambia unos pesos cada mes, una transferencia alta a un destino
nuevo y una glosa con un intento de instrucción, que se marca.
