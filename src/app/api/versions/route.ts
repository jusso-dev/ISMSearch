import { NextResponse } from "next/server";
import { getManifest } from "@/lib/ism/repository";

export async function GET() {
  return NextResponse.json(await getManifest(), {
    headers: { "cache-control": "public, max-age=60, stale-while-revalidate=300" },
  });
}
