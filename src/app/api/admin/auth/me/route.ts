import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";

export async function GET(req: Request) {
  return adminRoute(req, async (admin) =>
    NextResponse.json({ nome: admin.nome, email: admin.email }),
  );
}
