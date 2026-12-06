import type { NextConfig } from "next";

// Headers de seguridad base (AGENTS.md §Seguridad). La CSP con nonce se agrega
// en src/proxy.ts durante F1.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // App Hosting inyecta la config web (pública) en el build; se expone al cliente para Firebase Auth.
  env: { FIREBASE_WEBAPP_CONFIG: process.env.FIREBASE_WEBAPP_CONFIG ?? "" },
  transpilePackages: ["@kuadrai/shared", "@kuadrai/crypto", "@kuadrai/integrations", "@kuadrai/agents"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Link público de confirmación (T-18): el token va en la ruta. Sin Referer y sin caché.
      {
        source: "/confirmar/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      // Retorno público desde Payku (T-50): Payku puede agregar parámetros a la URL.
      {
        source: "/pago/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};

export default nextConfig;
