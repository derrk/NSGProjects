import { NextResponse } from "next/server";
import { isAdmin } from "../../../../lib/admin-auth";
import { supabaseConfigured } from "../../../../lib/supabase";
import { archiveAllActive } from "../../../../lib/reservations-service";
import { archiveAllTickets } from "../../../../lib/tickets-service";
import { getShow } from "../../../../lib/shows";

// Admin-only: reset for a fresh show — release every current hold/confirmation
// AND reset paid-ticket counts. Rows are kept ('released' / 'archived') as records;
// the UI double-confirms first.
export async function POST(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!supabaseConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  // Resetting is destructive and now only ever clears ONE show.
  let eventId: string | undefined;
  try {
    const body = await req.json();
    eventId = typeof body?.eventId === "string" ? body.eventId : undefined;
  } catch {
    /* no body — fall through to the unknown_show guard below */
  }
  const show = getShow(eventId);
  if (!show) return NextResponse.json({ error: "unknown_show" }, { status: 400 });
  try {
    const res = await archiveAllActive(show.id);
    let tickets = { count: 0 };
    try {
      tickets = await archiveAllTickets(show.id);
    } catch {
      /* tickets table may not exist / no tickets — reservations reset still counts */
    }
    return NextResponse.json({ ok: true, count: res.count, ticketCount: tickets.count });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error)?.message ?? e) }, { status: 400 });
  }
}
