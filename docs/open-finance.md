# Finanzas abiertas (SFA) — "listo para el SFA", no conectado

> Investigado el 2026-12-05. Fuentes principales: NCG 514 (https://www.cmfchile.cl/normativa/ncg_514_2024.pdf) y NCG 569 de 2026 (https://www.cmfchile.cl/normativa/ncg_569_2026.pdf).

## Qué es
La Ley 21.521 (Fintec, Título III) crea el Sistema de Finanzas Abiertas. Participantes: Instituciones Proveedoras de Información (IPI), Prestadores de Servicios Basados en Información (PSBI), Instituciones Proveedoras de Cuentas (IPC) y Proveedores de Servicios de Iniciación de Pagos (PSIP). Specs técnicas: https://openfinancechile.atlassian.net/wiki/spaces/OFAC/overview

## Consentimiento (NCG 569) → requisitos del flujo de kuadrAI
- Expreso, previo, libre, informado y específico; guardado en soporte duradero con sus circunstancias.
- Informar: tipo de información, servicio, institución receptora, período/frecuencia y finalidad, en lenguaje sencillo y accesible.
- Minimización: solo los datos y la vigencia estrictamente necesarios.
- **Prohibidos los dark patterns**: opciones premarcadas, destacar el "sí", condicionar el servicio, ocultar opciones.
- Vigencia máxima **36 meses** (opciones: un uso, 7 días, 1/3/6/12/36 meses). Renovar exige reautenticación en la IPI.
- **Panel de consentimientos** obligatorio: institución, finalidad, datos, fecha, plazo, estado (pendiente/rechazado/autorizado/expirado/revocado), quién lo otorgó; registro ≥ 5 años.
- Revocación por el mismo mecanismo con que se dio; al revocar: cortar acceso, **borrar datos** y actualizar el panel al instante.

## Calendario
- El SFA entra en vigor en **julio de 2027** (CMF, 1-jun-2026: https://www.cmfchile.cl/portal/prensa/625/w4-article-110881.html). Día exacto inferido: 3-jul-2027.
- La CMF debe habilitar un **Sandbox** y un Directorio 9 meses antes (≈ oct-2026, inferido).
- [NO VERIFICADO] el nombre "ATENA" para el sandbox: no aparece en la NCG 569. En UI y pitch decir "sandbox de la CMF".

## Categorías de datos (NCG 569, Tabla 3)
Términos y canales · identificación · posiciones históricas (24 meses) · transacciones (desfase ≤ 5 min, 24 meses) · productos vigentes y saldos · iniciación de pagos.

## Por qué kuadrAI no inicia pagos
Iniciar pagos exige inscripción en el **Registro de PSIP** de la CMF (art. 20 Ley 21.521), gestión de riesgos, garantías y póliza de seguro; un PSIP no puede mantener fondos de clientes. kuadrAI no está inscrita: solo prepara pagos y la persona los ejecuta.

## Ley 21.719
Vigente desde el **15-10-2027** (Ley 21.855, publicada el 23-11-2026). Fuentes secundarias: diarioconstitucional.cl, camara.cl. [Pendiente: texto oficial en bcn.cl.]
