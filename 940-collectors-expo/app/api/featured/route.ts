import { NextResponse } from "next/server";
import { supabaseConfigured } from "../../lib/supabase";
import { getFeaturedVendors } from "../../lib/reservations-service";
import { resolveShow } from "../../lib/shows";

export const dynamic = "force-dynamic";

// Featured vendors for the homepage. Small payload (starred vendors only), so it
// stays cheap even though it includes their logos.
export async function GET(req: Request) {
  if (!supabaseConfigured()) return NextResponse.json({ vendors: [] });
  const show = resolveShow(new URL(req.url).searchParams.get("show"));
  try {
    const vendors = await getFeaturedVendors(show.id);
    return NextResponse.json({ vendors });
  } catch (e) {
    return NextResponse.json(
      { vendors: [], error: String((e as Error)?.message ?? e) },
      { status: 500 }
    );
  }
}
