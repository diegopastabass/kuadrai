import { describe, expect, it } from "vitest";
import { aadPara, blindIndex, blindIndexRut, crearSealer } from "@kuadrai/crypto";
import { kekDePrueba, LocalKeyWrapper } from "@kuadrai/crypto/testing";
import type { SealedBox } from "@kuadrai/shared";
import { PEPPER_BLIND_INDEX_DEMO } from "./credenciales-demo";
import { generarSeed, indiceRut, indiceTelefono } from "./generar";

const AHORA = Date.UTC(2026, 11, 5, 15, 0, 0);

const esBox = (v: unknown): v is SealedBox =>
  typeof v === "object" && v !== null && (v as { v?: unknown }).v === 1 && typeof (v as { ct?: unknown }).ct === "string";

describe("seed con el sealer real de @kuadrai/crypto", () => {
  it("cada campo sellado abre con aadPara(ownerUid, coleccion/id) y los índices calzan", async () => {
    const sealer = crearSealer(new LocalKeyWrapper(kekDePrueba()));
    const seed = await generarSeed({ sealer, ahora: AHORA });
    let abiertos = 0;
    for (const d of seed.documentos) {
      const aad = aadPara(d.ownerUid, `${d.coleccion}/${d.id}`);
      for (const [campo, valor] of Object.entries(d.data)) {
        if (!esBox(valor)) continue;
        const plano = await sealer.open(valor, aad);
        expect(plano.length).toBeGreaterThan(0);
        abiertos++;
        // Un ciphertext copiado a otro documento no abre.
        await expect(sealer.open(valor, aadPara(d.ownerUid, `${d.coleccion}/otro`))).rejects.toThrow();
        const indice = d.data[campo.replace(/Sealed$/, "Index")];
        if (campo === "telefonoSealed") expect(indice).toBe(indiceTelefono(plano));
        else if (indice !== undefined) expect(indice).toBe(indiceRut(plano));
      }
    }
    expect(abiertos).toBeGreaterThan(30);
  });

  it("los índices usan el pepper de demo (≥ 32 bytes) y los prefijos rut:v1: / tel:v1:", () => {
    expect(Buffer.byteLength(PEPPER_BLIND_INDEX_DEMO, "utf8")).toBeGreaterThanOrEqual(32);
    expect(indiceRut("33.123.456-7")).toBe(blindIndexRut("33123456-7", PEPPER_BLIND_INDEX_DEMO));
    expect(indiceTelefono("+56 9 0000 1234")).toBe(blindIndex("tel:v1:56900001234", PEPPER_BLIND_INDEX_DEMO));
    expect(indiceTelefono("+56900001234")).toMatch(/^[0-9a-f]{64}$/);
  });
});
