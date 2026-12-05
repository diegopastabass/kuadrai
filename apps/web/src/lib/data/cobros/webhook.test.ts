import { describe, expect, it } from "vitest";
import { MAX_BYTES_WEBHOOK, leerTextoLimitado, parsearCuerpoWebhook } from "./webhook";

function stream(texto: string): ReadableStream<Uint8Array> {
  return new Response(texto).body!;
}

describe("leerTextoLimitado", () => {
  it("lee cuerpos chicos y corta los que pasan el límite", async () => {
    expect(await leerTextoLimitado(stream('{"order":"KUA-ABC234"}'))).toBe('{"order":"KUA-ABC234"}');
    expect(await leerTextoLimitado(stream("x".repeat(MAX_BYTES_WEBHOOK + 1)))).toBeNull();
    expect(await leerTextoLimitado(null)).toBe("");
  });
});

describe("parsearCuerpoWebhook", () => {
  it("acepta JSON y form-urlencoded", () => {
    expect(parsearCuerpoWebhook('{"transaction_id":"trx1","status":"success"}', "application/json")).toMatchObject({ transaction_id: "trx1" });
    expect(parsearCuerpoWebhook("transaction_id=trx1&order=KUA-ABC234", "application/x-www-form-urlencoded")).toMatchObject({
      transaction_id: "trx1",
      order: "KUA-ABC234",
    });
  });

  it("rechaza JSON roto, arreglos, primitivos y campos demasiado largos", () => {
    expect(parsearCuerpoWebhook("{", "application/json")).toBeNull();
    expect(parsearCuerpoWebhook("[]", "application/json")).toBeNull();
    expect(parsearCuerpoWebhook("42", null)).toBeNull();
    expect(parsearCuerpoWebhook(JSON.stringify({ order: "x".repeat(41) }), "application/json")).toBeNull();
    expect(parsearCuerpoWebhook(JSON.stringify({ transaction_id: 5 }), "application/json")).toBeNull();
  });
});
