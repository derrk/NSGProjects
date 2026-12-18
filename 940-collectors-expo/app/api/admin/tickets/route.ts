import { NextResponse } from "next/server";
import { isAdmin } from "../../../lib/admin-auth";
import { supabaseConfigured } from "../../../lib/supabase";
import { listTicketOrders } from "../../../lib/tickets-service";
import { resolveShow } from "../../../lib/shows";

// Admin: list ticket orders for check-in + export.
export async function GET(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!supabaseConfigured()) return NextResponse.json({ configured: false, tickets: [] });
  try {
    const tickets = await listTicketOrders(resolveShow(new URL(req.url).searchParams.get("show")).id);
    return NextResponse.json({ configured: true, tickets });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error)?.message ?? e), tickets: [] }, { status: 500 });
  }
}
