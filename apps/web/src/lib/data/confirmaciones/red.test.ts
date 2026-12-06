import { describe, expect, it } from "vitest";
import { HOPS_POR_DEFECTO, hopsDeConfianza, ipDelCliente, normalizarIp } from "./red";

describe("hopsDeConfianza", () => {
  it("lee KUADRAI_PROXY_HOPS y cae al por defecto si es inválido", () => {
    expect(hopsDeConfianza({})).toBe(HOPS_POR_DEFECTO);
    expect(HOPS_POR_DEFECTO).toBe(2);
    expect(hopsDeConfianza({ KUADRAI_PROXY_HOPS: "1" })).toBe(1);
    expect(hopsDeConfianza({ KUADRAI_PROXY_HOPS: "3" })).toBe(3);
    for (const v of ["0", "-1", "1.5", "abc", "99", ""]) expect(hopsDeConfianza({ KUADRAI_PROXY_HOPS: v })).toBe(HOPS_POR_DEFECTO);
  });
});

describe("ipDelCliente", () => {
  it("toma partes[len - hops]: lo que agregaron los proxies de confianza", () => {
    expect(ipDelCliente("203.0.113.7, 35.191.0.1", 2)).toBe("203.0.113.7");
    expect(ipDelCliente("203.0.113.7, 10.0.0.1, 35.191.0.1", 3)).toBe("203.0.113.7");
    expect(ipDelCliente("203.0.113.7", 1)).toBe("203.0.113.7");
  });

  it("entradas forjadas por el cliente al inicio no cambian la clave", () => {
    const real = ipDelCliente("203.0.113.7, 35.191.0.1", 2);
    expect(ipDelCliente("1.1.1.1, 203.0.113.7, 35.191.0.1", 2)).toBe(real);
    expect(ipDelCliente("9.9.9.9, 8.8.8.8, 7.7.7.7, 203.0.113.7, 35.191.0.1", 2)).toBe(real);
    expect(ipDelCliente("basura,,  , 203.0.113.7, 35.191.0.1", 2)).toBe(real);
  });

  it("menos entradas que saltos (local) o sin cabecera", () => {
    expect(ipDelCliente("127.0.0.1", 2)).toBe("127.0.0.1");
    expect(ipDelCliente(null, 2)).toBe("sin-ip");
    expect(ipDelCliente(" , ", 2)).toBe("sin-ip");
  });

  it("IPv6 del mismo /64 da la misma clave", () => {
    const a = ipDelCliente("2001:db8:85a3:12::1, 35.191.0.1", 2);
    const b = ipDelCliente("2001:db8:85a3:12:ffff:abcd:1:2, 35.191.0.1", 2);
    expect(a).toBe("2001:db8:85a3:12::/64");
    expect(b).toBe(a);
    expect(ipDelCliente("2001:db8:85a3:13::1, 35.191.0.1", 2)).not.toBe(a);
  });
});

describe("normalizarIp", () => {
  it("IPv4, puerto, corchetes, mapeada y zona", () => {
    expect(normalizarIp("203.0.113.7:4431")).toBe("203.0.113.7");
    expect(normalizarIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizarIp("[2001:DB8::1]:443")).toBe("2001:db8:0:0::/64");
    expect(normalizarIp("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(normalizarIp("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe("2001:db8:0:0::/64");
    expect(normalizarIp("::1")).toBe("0:0:0:0::/64");
  });

  it("valores raros no revientan y quedan acotados", () => {
    expect(normalizarIp("1:2:3::4::5")).toBe("1:2:3::4::5");
    expect(normalizarIp("x".repeat(200))).toHaveLength(64);
    expect(normalizarIp("")).toBe("sin-ip");
  });
});
