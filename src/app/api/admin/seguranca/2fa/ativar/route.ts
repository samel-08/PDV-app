import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { ativarSegundoFator } from "@/lib/plataforma/segundo-fator";

const schema = z.object({ codigo: z.string().trim().max(10) });

/** Confirma o primeiro código e devolve, uma única vez, os códigos de recuperação. */
export async function POST(req: Request) {
  return adminRoute(req, async (admin) =>
    NextResponse.json(await ativarSegundoFator(admin, schema.parse(await req.json()).codigo)),
  );
}
