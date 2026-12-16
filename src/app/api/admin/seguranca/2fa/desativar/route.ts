import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { desativarSegundoFator } from "@/lib/plataforma/segundo-fator";

const schema = z
  .object({
    senha: z.string().min(1).max(256),
    codigo: z.string().trim().max(10).optional(),
    codigoRecuperacao: z.string().trim().max(20).optional(),
  })
  .refine((v) => Boolean(v.codigo) !== Boolean(v.codigoRecuperacao), "Informe um código.");

/** Desativa exigindo a senha e um segundo fator válido. */
export async function POST(req: Request) {
  return adminRoute(req, async (admin) =>
    NextResponse.json(await desativarSegundoFator(admin, schema.parse(await req.json()))),
  );
}
