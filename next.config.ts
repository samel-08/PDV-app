import type { NextConfig } from "next";

/**
 * Otimizações para produção em hardware limitado (ex.: Lubuntu, 2 GB RAM):
 * - `output: "standalone"`: build mínimo para copiar só o necessário ao servidor.
 * - `optimizePackageImports`: tree-shaking mais agressivo em pacotes com muitos submódulos.
 * - `removeConsole`: menos I/O no runtime (mantém error/warn).
 * - `productionBrowserSourceMaps: false`: build mais rápido e bundle menor.
 */
const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  compress: true,
  output: "standalone",
  compiler: {
    removeConsole:
      process.env.NODE_ENV === "production"
        ? { exclude: ["error", "warn"] }
        : false,
  },
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "@tanstack/react-query",
      "recharts",
    ],
  },
  serverExternalPackages: ["csv-parse"],
  // Cabeçalhos de segurança básicos. HSTS fica no proxy HTTPS (docs/deploy-producao.md);
  // uma Content-Security-Policy completa está registrada como pendência.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
