/**
 * Nombres de colecciones de Firestore. Fuente única: no escribas strings de
 * colecciones en otros lados. Toda colección nueva necesita su regla y su test
 * en firestore.rules / tests/rules.
 */
export const COLLECTIONS = {
  // Infraestructura (documento de stack)
  users: "users",
  /** RUT tomado por un uid, rutRegistrados/{rutIndex} = { uid, creadoEn } (T-55): unicidad del RUT al registrarse, solo servidor. */
  rutRegistrados: "rutRegistrados",
  runs: "runs",
  approvals: "approvals",
  audit: "audit",
  /** Cabeza de la cadena de auditoría por usuario { hash, n }: detecta truncamiento (auditoría T-06). */
  auditHeads: "auditHeads",
  /** Contadores de límite de frecuencia por usuario y acción, rateLimits/{uid | telefonoIndex}: solo Admin SDK. */
  rateLimits: "rateLimits",
  // Contrapartes y SII
  counterparties: "counterparties",
  taxDocuments: "taxDocuments",
  obligations: "obligations",
  // Servicios a honorarios
  agreements: "agreements",
  services: "services",
  confirmations: "confirmations",
  receipts: "receipts",
  // Cobros y pagos (Payku)
  charges: "charges",
  preparedPayments: "preparedPayments",
  mandates: "mandates",
  /** Cuentas de cobro del receptor para PayOut en sandbox (ADR-0008): datos sellados, solo servidor. */
  payoutAccounts: "payoutAccounts",
  /** Reserva de un número de cuenta para un solo uid, payoutAccountIndex/{cuentaIndex} (T-44c): solo servidor. */
  payoutAccountIndex: "payoutAccountIndex",
  /** PayOut de la wallet de la pyme en sandbox (ADR-0008): solo servidor. */
  payouts: "payouts",
  /** Reservas e idempotencia de operaciones de dinero ({uid}_{key}): solo servidor. */
  idempotency: "idempotency",
  // Conciliación
  bankMovements: "bankMovements",
  reconciliations: "reconciliations",
  rules: "reconciliationRules",
  // Ejes del track
  ledgers: "ledgers",
  splits: "splits",
  aliases: "aliases",
  savingsGoals: "savingsGoals",
  consents: "consents",
  negotiations: "negotiations",
  // Riesgo (E-11): alertas con retención interna
  alerts: "alerts",
  // Canal WhatsApp (T-45, solo mock): todo solo servidor; el teléfono va sellado y con blind index `tel:v1:`
  /** Vínculo teléfono ↔ uid, waVinculos/{telefonoIndex}: solo servidor. */
  waVinculos: "waVinculos",
  /** Vinculación pendiente con código de 6 dígitos (hash, TTL 10 min), waVinculaciones/{uid}: solo servidor. */
  waVinculaciones: "waVinculaciones",
  /** Mensajes de la conversación (entrantes y salientes del mock), contenido sellado: solo servidor. */
  waMensajes: "waMensajes",
  /** Idempotencia del webhook por wamid, waEventos/{sha256}: solo servidor. */
  waEventos: "waEventos",
  /** Propuestas de venta por WhatsApp con token de un solo uso (hash, TTL 10 min): solo servidor. */
  waPropuestas: "waPropuestas",
  // Entender mi plata (T-47)
  /** Reglas propias de categoría de gastos, expenseRules/{uid}_{claveRegla}: solo servidor (sin glosas en claro). */
  expenseRules: "expenseRules",
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

/**
 * Colecciones "de usuario": el dueño (ownerUid) puede leer, nadie escribe desde
 * el cliente. firestore.rules y tests/rules se generan contra esta lista.
 */
export const OWNER_READ_COLLECTIONS = [
  COLLECTIONS.runs,
  COLLECTIONS.approvals,
  COLLECTIONS.audit,
  COLLECTIONS.counterparties,
  COLLECTIONS.taxDocuments,
  COLLECTIONS.obligations,
  COLLECTIONS.agreements,
  COLLECTIONS.services,
  COLLECTIONS.receipts,
  COLLECTIONS.charges,
  COLLECTIONS.preparedPayments,
  COLLECTIONS.mandates,
  COLLECTIONS.bankMovements,
  COLLECTIONS.reconciliations,
  COLLECTIONS.rules,
  COLLECTIONS.ledgers,
  COLLECTIONS.splits,
  COLLECTIONS.aliases,
  COLLECTIONS.savingsGoals,
  COLLECTIONS.consents,
  COLLECTIONS.negotiations,
  COLLECTIONS.alerts,
] as const;

/** Colecciones sin ninguna lectura desde el cliente (solo servidor). */
export const SERVER_ONLY_COLLECTIONS = [
  COLLECTIONS.confirmations,
  COLLECTIONS.auditHeads,
  COLLECTIONS.rateLimits,
  COLLECTIONS.payoutAccounts,
  COLLECTIONS.payoutAccountIndex,
  COLLECTIONS.payouts,
  COLLECTIONS.idempotency,
  COLLECTIONS.waVinculos,
  COLLECTIONS.waVinculaciones,
  COLLECTIONS.waMensajes,
  COLLECTIONS.waEventos,
  COLLECTIONS.waPropuestas,
  COLLECTIONS.expenseRules,
  COLLECTIONS.rutRegistrados,
] as const;
