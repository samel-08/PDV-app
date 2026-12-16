import { NextResponse } from "next/server";

/** Liveness: o processo responde. Não consulta o banco. */
export async function GET() {
  return NextResponse.json(
    { status: "ok" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
