import { z } from "zod";
import { DocBaseSchema } from "./common";

/**
 * "Entender mi plata" (E-10, T-47): categorías de movimientos de la cartola y
 * reglas propias que crea la persona al corregir una categoría.
 */

/** Categorías de GASTO (cargos). Orden = orden en que se muestran. */
export const CategoriaGastoSchema = z.enum([
  "arriendo",
  "insumos",
  "transporte",
  "servicios_basicos",
  "suscripciones",
  "impuestos",
  "comisiones",
  "sueldos_honorarios",
  "transferencias_personas",
  "otros",
]);
export type CategoriaGasto = z.infer<typeof CategoriaGastoSchema>;

/** Toda categoría de un movimiento: gastos más entradas y traspasos entre cuentas propias. */
export const CategoriaMovimientoSchema = z.enum([...CategoriaGastoSchema.options, "ingreso", "traspaso_propio"]);
export type CategoriaMovimiento = z.infer<typeof CategoriaMovimientoSchema>;

/**
 * Regla propia de categorización (colección solo de servidor `expenseRules`).
 * No guarda la glosa: solo su huella (`claveRegla`, HMAC-SHA256 hex con el pepper
 * de blind index sobre uid + glosa normalizada sin dígitos, v2 desde T-60), así una cartola con nombres de terceros no queda
 * copiada en otra colección. Id del documento: `{uid}_{claveRegla}`.
 */
export const ReglaCategoriaSchema = DocBaseSchema.extend({
  claveRegla: z.string().regex(/^[0-9a-f]{64}$/),
  categoria: CategoriaMovimientoSchema,
});
export type ReglaCategoria = z.infer<typeof ReglaCategoriaSchema>;
