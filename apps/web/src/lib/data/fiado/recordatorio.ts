/**
 * Recordatorio amable de fiado (puro). kuadrAI SOLO genera el texto: la persona
 * lo revisa, lo copia y lo envía ella misma. No hay envío automático.
 */
export interface DatosRecordatorio {
  /** Nombre visible del cliente ("Josefa R."). */
  nombre: string;
  /** Saldo ya formateado con `formatearClp`. */
  saldoClp: string;
  /** Link de cobro https abierto, si hay uno. */
  url?: string;
}

/** Primer nombre para saludar ("Josefa R." → "Josefa"; "Don Pepe" → "Don Pepe"). */
function saludo(nombre: string): string {
  const limpio = nombre.trim().replace(/\s+/g, " ");
  if (/^(don|doña|sra\.?|sr\.?|señora|señor|tía|tío|vecina|vecino)\s/i.test(limpio)) return limpio.split(" ").slice(0, 2).join(" ");
  return limpio.split(" ")[0] ?? limpio;
}

function esHttps(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export function textoRecordatorio(d: DatosRecordatorio): string {
  const lineas = [
    `Hola ${saludo(d.nombre)}, ¿cómo estás? Te escribo por la libreta: quedó un saldo de ${d.saldoClp}.`,
    "Cuando puedas, me avisas o lo vamos abonando por partes, sin apuro.",
  ];
  if (d.url && esHttps(d.url)) lineas.push(`Si te acomoda, puedes abonar con este link de pago: ${d.url}`);
  lineas.push("¡Gracias!");
  return lineas.join("\n");
}
