import type { Metadata } from "next";
import { headers } from "next/headers";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";

/** `display: "swap"` evita texto invisível por muito tempo em CPU/rede lentos. */
const inter = Inter({ subsets: ["latin"], display: "swap", adjustFontFallback: true });

export const metadata: Metadata = {
  title: "PDV Comércio",
  description: "Sistema de ponto de venda para pequeno e médio comércio",
};

/**
 * Lê o nonce da Content-Security-Policy desta resposta (middleware): o script
 * do tema precisa dele. Por isso as páginas são renderizadas a cada pedido.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <body className={`${inter.className} min-h-dvh`}>
        <Providers nonce={nonce}>{children}</Providers>
      </body>
    </html>
  );
}
