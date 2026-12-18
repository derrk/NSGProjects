import { NextResponse } from "next/server";
import { isAdmin } from "../../../../lib/admin-auth";
import { supabaseConfigured } from "../../../../lib/supabase";
import { archiveAllTickets } from "../../../../lib/tickets-service";
import { getShow } from "../../../../lib/shows";

// Admin-only: reset online-ticket counts for a new show (tickets ONLY — does not
// touch table reservations/holds). Paid orders become 'archived' (kept as records).
export async function POST(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!supabaseConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  // Only ever resets one show's ticket counts.
  let eventId: string | undefined;
  try {
    const body = await req.json();
    eventId = typeof body?.eventId === "string" ? body.eventId : undefined;
  } catch {
    /* no body — rejected below */
  }
  const show = getShow(eventId);
  if (!show) return NextResponse.json({ error: "unknown_show" }, { status: 400 });
  try {
    const result = await archiveAllTickets(show.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error)?.message ?? e) }, { status: 400 });
  }
}
