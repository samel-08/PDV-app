import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { regenerarCodigos } from "@/lib/plataforma/segundo-fator";

const schema = z.object({ codigo: z.string().trim().max(10) });

/** Novos códigos de recuperação (os anteriores deixam de valer). */
export async function POST(req: Request) {
  return adminRoute(req, async (admin) =>
    NextResponse.json(await regenerarCodigos(admin, schema.parse(await req.json()).codigo)),
  );
}
