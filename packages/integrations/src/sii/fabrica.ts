import type { SiiConnector } from "@kuadrai/shared";
import { MockSiiAdapter, type OpcionesMockSii } from "./mock-sii-adapter";
import { ProveedorAdapter } from "./proveedor-adapter";

/**
 * Fábrica pura del conector SII según el entorno. Por defecto, el mock.
 * - `KUADRAI_SII_ADAPTER=proveedor` → esqueleto que falla con "no configurado".
 * - El RcvArchivoAdapter no sale de aquí: se construye por cada archivo subido.
 * Nunca lee `process.env` por su cuenta: quien llama le pasa el entorno.
 */
export function crearSiiConnector(
  env: Readonly<Record<string, string | undefined>> = {},
  opcionesMock: OpcionesMockSii = {},
): SiiConnector {
  switch (env.KUADRAI_SII_ADAPTER?.trim().toLowerCase()) {
    case "proveedor":
      return new ProveedorAdapter();
    default:
      return new MockSiiAdapter(opcionesMock);
  }
}
