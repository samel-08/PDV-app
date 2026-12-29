"use client";

import qrcode from "qrcode-generator";
import { useMemo } from "react";

/**
 * QR Code desenhado como SVG no próprio navegador. O conteúdo (por exemplo, o
 * segredo do autenticador) nunca sai da página nem passa por serviço externo.
 */
export function QrCode({ texto, titulo }: { texto: string; titulo: string }) {
  const { lado, caminho } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(texto);
    qr.make();
    const modulos = qr.getModuleCount();
    let d = "";
    for (let y = 0; y < modulos; y++)
      for (let x = 0; x < modulos; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    // Margem de 4 módulos exigida para a leitura.
    return { lado: modulos + 8, caminho: d };
  }, [texto]);
  return (
    <svg
      role="img"
      aria-label={titulo}
      viewBox={`0 0 ${lado} ${lado}`}
      shapeRendering="crispEdges"
      className="h-52 w-52 rounded-xl border border-zinc-200 bg-white"
    >
      <path d={caminho} fill="#000" />
    </svg>
  );
}
