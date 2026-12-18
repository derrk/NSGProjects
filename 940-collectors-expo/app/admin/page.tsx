"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { formatUSD, getTable, SEATING_TABLES, TABLE_LAYOUT } from "../reserve/tables";
import { EVENT_DATE_ISO, EVENT_DATE_LABEL } from "../lib/site";
import ExpoFloorMap, { type FloorStatus } from "../reserve/ExpoFloorMap";
import {
  SHOWS,
  SHOW_IDS,
  currentShow,
  resolveShow,
  daysUntil,
  tablePriceCentsFor,
  type ShowConfig,
} from "../lib/shows";
import { saveImageDataUrl } from "../lib/save-image";
import { fileToLogoDataUrl } from "../lib/image-upload";

// Sellable vendor tables (category "vendor" — excludes ticketing / HQ / seating / reserved).
const BOOKABLE_TABLE_COUNT = TABLE_LAYOUT.filter((t) => (t.category ?? "vendor") === "vendor").length;

interface AdminReservation {
  id: string;
  resCode: string;
  status: string;
  business: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  phone: string | null;
  instagram: string | null;
  category: string | null;
  photo: string | null;
  amountCents: number;
  promoCode: string | null;
  featured: boolean;
  spotlightPosted: boolean;
  createdAt: string;
  tables: number[];
}

interface AdminInquiry {
  id: string;
  business: string | null;
  contactName: string | null;
  email: string;
  phone: string | null;
  products: string[];
  tablesRequested: string | null;
  website: string | null;
  social: string | null;
  notes: string | null;
  status: string;
  createdAt: string;
}

interface AdminTicket {
  id: string;
  orderCode: string;
  name: string;
  phone: string;
  email: string;
  vipQty: number;
  gaQty: number;
  extraEntries: number;
  giveawayEntries: number;
  amountCents: number;
  status: string;
  paidAt: string | null;
  createdAt: string;
}

interface AdminPromo {
  code: string;
  type: "fixed" | "percent" | "table_price";
  value: number;
  label: string;
  maxUses?: number;
  active: boolean;
  used: number;
  remaining: number | null;
}

function csvCell(v: unknown): string {
  let s = String(v ?? "");
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR lead chars).
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function AdminPage() {
  // Which show every panel on this page is about. Persisted so a reload keeps
  // you where you were; every fetch below carries it.
  const [showId, setShowId] = useState<string>(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("admin.showId");
      if (saved && SHOW_IDS.includes(saved)) return saved;
    }
    return currentShow().id;
  });
  const show = resolveShow(showId);
  const q = `show=${encodeURIComponent(show.id)}`;
  useEffect(() => {
    try { window.localStorage.setItem("admin.showId", show.id); } catch { /* private mode */ }
  }, [show.id]);

  const [authed, setAuthed] = useState<boolean | null>(null);
  const [configured, setConfigured] = useState(true);
  const [passcode, setPasscode] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [rows, setRows] = useState<AdminReservation[]>([]);
  const [inquiries, setInquiries] = useState<AdminInquiry[]>([]);
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [ticketSearch, setTicketSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [editRes, setEditRes] = useState<AdminReservation | null>(null);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [flash, setFlash] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [mapTable, setMapTable] = useState<number | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [mapSearch, setMapSearch] = useState("");
  const [promoCodes, setPromoCodes] = useState<AdminPromo[]>([]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/reservations?${q}`, { cache: "no-store" });
    if (res.status === 401) {
      setAuthed(false);
      return;
    }
    if (!res.ok) {
      // Don't silently blank the list on a server error — say something.
      setAuthed(true);
      setFlash({
        text: "Couldn't load reservations — the server returned an error. If you just deployed, make sure the database migration has been run.",
        kind: "error",
      });
      return;
    }
    const json = await res.json();
    setAuthed(true);
    setConfigured(json.configured !== false);
    setRows(json.reservations ?? []);
    const iq = await fetch("/api/admin/inquiries", { cache: "no-store" });
    if (iq.ok) {
      const ij = await iq.json();
      setInquiries(ij.inquiries ?? []);
    }
    const tk = await fetch(`/api/admin/tickets?${q}`, { cache: "no-store" });
    if (tk.ok) {
      const tj = await tk.json();
      setTickets(tj.tickets ?? []);
    } else {
      setFlash({
        text: "Couldn't load online ticket orders — the server returned an error. If you just deployed, make sure the ticket_orders migration (0005) has been run.",
        kind: "error",
      });
    }
    const pc = await fetch("/api/admin/promos", { cache: "no-store" });
    if (pc.ok) {
      const pj = await pc.json();
      setPromoCodes(pj.codes ?? []);
    }
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 5000);
    return () => clearTimeout(t);
  }, [flash]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setLoginError(j.error === "admin_not_configured" ? "Admin passcode isn't set on the server yet." : "Incorrect passcode.");
      return;
    }
    setPasscode("");
    await load();
  };

  const act = async (resCode: string, action: "confirm" | "release" | "pending") => {
    setBusy(resCode + action);
    await fetch("/api/admin/reservations/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resCode, action }),
    });
    await load();
    setBusy(null);
  };

  const holdTable = async (id: number, label: string) => {
    setBusy("hold" + id);
    try {
      const res = await fetch("/api/admin/reservations/hold", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: show.id, tableNumbers: [id], label }),
      });
      const j = await res.json().catch(() => ({}));
      setFlash(
        res.ok
          ? { text: `Table ${id} held.`, kind: "ok" }
          : { text: j.error === "conflict" ? `Table ${id} is already taken.` : "Couldn't hold the table.", kind: "error" }
      );
    } catch {
      setFlash({ text: "Couldn't hold the table.", kind: "error" });
    }
    setMapTable(null);
    await load();
    setBusy(null);
  };

  const archiveAll = async () => {
    setBusy("archive");
    try {
      const res = await fetch("/api/admin/reservations/archive-all", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: show.id }),
      });
      const j = await res.json().catch(() => ({}));
      setFlash(
        res.ok
          ? { text: `Fresh show started — cleared ${j.count ?? 0} hold(s) and reset ${j.ticketCount ?? 0} ticket order(s).`, kind: "ok" }
          : { text: "Couldn't reset — try again.", kind: "error" }
      );
    } catch {
      setFlash({ text: "Couldn't clear holds — try again.", kind: "error" });
    }
    setArchiveOpen(false);
    await load();
    setBusy(null);
  };

  const resetTickets = async () => {
    if (!confirm("Reset online-ticket counts to zero for the new show? Past paid orders are archived (kept as records), NOT deleted. This does not affect table holds.")) return;
    setBusy("resettix");
    try {
      const res = await fetch("/api/admin/tickets/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: show.id }),
      });
      const j = await res.json().catch(() => ({}));
      setFlash(
        res.ok
          ? { text: `Ticket counts reset — archived ${j.count ?? 0} past order(s).`, kind: "ok" }
          : { text: typeof j.error === "string" && j.error ? `Couldn't reset: ${j.error}` : "Couldn't reset ticket counts.", kind: "error" }
      );
    } catch {
      setFlash({ text: "Couldn't reset ticket counts.", kind: "error" });
    }
    await load();
    setBusy(null);
  };

  const createPromo = async (payload: {
    code: string; type: string; value: number; label: string; maxUses: number | null;
  }): Promise<boolean> => {
    setBusy("createpromo");
    let ok = false;
    try {
      const res = await fetch("/api/admin/promos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json().catch(() => ({}));
      ok = res.ok;
      setFlash(
        res.ok
          ? { text: `Code ${payload.code.toUpperCase()} created.`, kind: "ok" }
          : { text: typeof j.error === "string" && j.error ? `Couldn't create: ${j.error}` : "Couldn't create code.", kind: "error" }
      );
    } catch {
      setFlash({ text: "Couldn't create code.", kind: "error" });
    }
    await load();
    setBusy(null);
    return ok;
  };

  const promoAction = async (code: string, action: "activate" | "deactivate" | "delete") => {
    if (action === "delete" && !confirm(`Delete code ${code}? (Reservations that already used it keep their discount.)`)) return;
    setBusy(code + action);
    try {
      const res = await fetch("/api/admin/promos/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, action }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setFlash({ text: typeof j.error === "string" ? `Couldn't update: ${j.error}` : "Couldn't update code.", kind: "error" });
      }
    } catch {
      setFlash({ text: "Couldn't update code.", kind: "error" });
    }
    await load();
    setBusy(null);
  };

  const resendEmail = async (resCode: string) => {
    setBusy(resCode + "resend");
    try {
      const res = await fetch("/api/admin/reservations/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resCode, action: "resend" }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setFlash({ text: `Confirmation email re-sent (${resCode}).`, kind: "ok" });
      } else {
        const msg =
          j.error === "email_not_configured"
            ? "Email isn't set up on the server yet — nothing sent."
            : typeof j.error === "string" && j.error
            ? `Couldn't resend: ${j.error}`
            : "Couldn't resend — try again.";
        setFlash({ text: msg, kind: "error" });
      }
    } catch {
      setFlash({ text: "Couldn't resend — try again.", kind: "error" });
    }
    setBusy(null);
  };

  const toggleFeature = async (resCode: string, next: boolean) => {
    setBusy(resCode + "feature");
    try {
      const res = await fetch("/api/admin/reservations/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resCode, action: next ? "feature" : "unfeature" }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setFlash({
          text: typeof j.error === "string" ? `Couldn't update: ${j.error}` : "Couldn't update featured.",
          kind: "error",
        });
      }
      await load();
    } catch {
      setFlash({ text: "Couldn't update featured.", kind: "error" });
    }
    setBusy(null);
  };

  const toggleSpotlight = async (resCode: string, next: boolean) => {
    setBusy(resCode + "spotlight");
    try {
      const res = await fetch("/api/admin/reservations/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resCode, action: next ? "spotlight" : "unspotlight" }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setFlash({
          text: typeof j.error === "string" ? `Couldn't update: ${j.error}` : "Couldn't update spotlight.",
          kind: "error",
        });
      }
      await load();
    } catch {
      setFlash({ text: "Couldn't update spotlight.", kind: "error" });
    }
    setBusy(null);
  };

  const exportTicketsCsv = () => {
    const header = ["Order", "Name", "Phone", "Email", "VIP", "General", "ExtraEntries", "GiveawayEntries", "AmountUSD", "PaidAt"];
    const lines = paidTickets.map((t) => [
      t.orderCode, t.name, t.phone, t.email, t.vipQty, t.gaQty, t.extraEntries, t.giveawayEntries,
      (t.amountCents / 100).toFixed(2), t.paidAt ?? "",
    ]);
    const csv = [header, ...lines].map((r) => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "940-expo-tickets.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  // Vendor check-in list: confirmed + pending vendors only (no released/cancelled
  // rows), with table number(s), paid status, and full contact info. Fields are
  // trimmed of stray whitespace. Sorted A→Z by business so the check-in counter
  // can find a vendor by name.
  const exportVendorsCsv = () => {
    const header = [
      "Status", "Business", "First name", "Last name", "Email", "Phone",
      "Instagram", "Logo uploaded", "Spotlight posted", "Category", "Tables", "Table count", "Amount paid (USD)",
      "Promo code", "Reservation", "Booked",
    ];
    const statusLabel = (s: string) =>
      s === "confirmed" ? "Confirmed (paid)" : s === "pending" ? "Pending" : s;
    const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
    const vendorRows = rows
      .filter((r) => r.status === "confirmed" || r.status === "pending")
      .sort((a, b) =>
        (a.business || "").localeCompare(b.business || "", undefined, { sensitivity: "base" })
      );
    const lines = vendorRows.map((r) => [
      statusLabel(r.status),
      clean(r.business),
      clean(r.firstName),
      clean(r.lastName),
      clean(r.email),
      clean(r.phone),
      clean(r.instagram),
      r.photo && r.photo.startsWith("data:image/") ? "Yes" : "No",
      r.spotlightPosted ? "Yes" : "No",
      clean(r.category),
      [...r.tables].sort((a, b) => a - b).join(" "),
      r.tables.length,
      (r.amountCents / 100).toFixed(2),
      clean(r.promoCode),
      r.resCode,
      r.createdAt ? new Date(r.createdAt).toLocaleDateString() : "",
    ]);
    const csv = [header, ...lines].map((r) => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "940-expo-vendors.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const archiveInquiry = async (id: string, status: "new" | "archived") => {
    setBusy(id);
    await fetch("/api/admin/inquiries/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    await load();
    setBusy(null);
  };

  const newInquiries = inquiries.filter((i) => i.status !== "archived");
  const pending = rows.filter((r) => r.status === "pending");
  const confirmed = rows.filter((r) => r.status === "confirmed");
  // Floor-map status (held/confirmed) from the current reservations.
  const statusMap = useMemo(() => {
    const m: FloorStatus = {};
    for (const r of rows) {
      if (r.status !== "pending" && r.status !== "confirmed") continue;
      for (const t of r.tables) m[t] = r.status === "confirmed" ? "confirmed" : "held";
    }
    return m;
  }, [rows]);
  const resForTable = (id: number) =>
    rows.find((r) => (r.status === "pending" || r.status === "confirmed") && r.tables.includes(id));
  // Floor-map search: highlight a table by number, or a vendor's tables by name.
  const mapMatch = useMemo(() => {
    const q = mapSearch.trim().toLowerCase();
    if (!q) return { set: new Set<number>(), note: "" };
    if (/^\d+$/.test(q)) {
      const id = parseInt(q, 10);
      return { set: new Set<number>([id]), note: getTable(id) ? `Table ${id}` : `Table ${id} — not in this layout` };
    }
    const matches = rows.filter(
      (r) => (r.status === "pending" || r.status === "confirmed") && (r.business || "").toLowerCase().includes(q)
    );
    const set = new Set<number>();
    matches.forEach((r) => r.tables.forEach((t) => set.add(t)));
    const note = matches.length
      ? matches.map((r) => `${r.business}: ${[...r.tables].sort((a, b) => a - b).join(", ")}`).join(" · ")
      : "No vendor match";
    return { set, note };
  }, [mapSearch, rows]);
  const totalConfirmed = confirmed.reduce((s, r) => s + r.amountCents, 0);
  // Count TABLES, not reservations (a vendor may hold multiple), and only tables
  // that are actually part of the bookable pool (exclude any stranded on removed
  // / founder / seating tables so availability math stays correct).
  const bookableTables = (ts: number[]) =>
    ts.filter((t) => (getTable(t)?.category ?? "vendor") === "vendor");
  const tablesSold = confirmed.reduce((s, r) => s + bookableTables(r.tables).length, 0);
  const pendingTables = pending.reduce((s, r) => s + bookableTables(r.tables).length, 0);
  const availableTables = Math.max(0, BOOKABLE_TABLE_COUNT - tablesSold - pendingTables);
  const daysUntilShow = Math.max(0, daysUntil(show));
  const soldPct = BOOKABLE_TABLE_COUNT
    ? Math.round(((tablesSold + pendingTables) / BOOKABLE_TABLE_COUNT) * 100)
    : 0;

  // Online tickets.
  const paidTickets = tickets.filter((t) => t.status === "paid");
  const ticketRevenue = paidTickets.reduce((s, t) => s + t.amountCents, 0);
  // Revenue by STATUS: confirmed = money actually collected (paid table fees +
  // paid tickets); pending = table fees on holds not yet paid (money still owed).
  const pendingRevenue = pending.reduce((s, r) => s + r.amountCents, 0);
  const confirmedRevenue = totalConfirmed + ticketRevenue;
  // Projected take if every pending hold pays.
  const projectedTotal = confirmedRevenue + pendingRevenue;
  const vipSold = paidTickets.reduce((s, t) => s + t.vipQty, 0);
  const gaSold = paidTickets.reduce((s, t) => s + t.gaQty, 0);
  const entriesTotal = paidTickets.reduce((s, t) => s + t.giveawayEntries, 0);
  const ticketMatches = ticketSearch.trim()
    ? paidTickets.filter((t) => t.name.toLowerCase().includes(ticketSearch.trim().toLowerCase()))
    : paidTickets;

  return (
    <main className="min-h-screen px-4 sm:px-8 py-10 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-8">
        <div>
          <p className="pixel-eyebrow text-[#A855F7] mb-2">940 Collector&apos;s Expo</p>
          <h1 className="text-2xl font-black text-white">Vendor Admin</h1>
        </div>
        <a href="/" className="text-sm text-[#E5E7EB]/50 hover:text-white">← Site</a>
      </div>

      {authed === null && <p className="text-[#E5E7EB]/50">Loading…</p>}

      {authed === false && (
        <form onSubmit={login} className="retro-panel p-6 max-w-sm">
          <label className="block text-sm font-medium text-[#E5E7EB]/70 mb-2">Admin passcode</label>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Enter passcode"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0713] border border-white/10 text-white focus:outline-none focus:border-[#A855F7]/50 text-sm mb-3"
          />
          {loginError && <p className="text-sm text-red-400 mb-3">{loginError}</p>}
          <button type="submit" className="retro-btn w-full">Log In</button>
        </form>
      )}

      {authed && !configured && (
        <div className="retro-panel p-6">
          <p className="text-[#FACC15] font-bold mb-2">Backend not configured</p>
          <p className="text-sm text-[#E5E7EB]/60">
            Add <code className="text-[#A855F7]">SUPABASE_URL</code>,{" "}
            <code className="text-[#A855F7]">SUPABASE_SERVICE_ROLE_KEY</code>, and run the SQL migration to
            enable live reservations. Until then the public site runs on per-browser storage.
          </p>
        </div>
      )}

      {authed && configured && (
        <div className="space-y-8">
          {/* Toolbar */}
          <div className="flex items-center justify-between gap-3">
            {flash ? (
              <p
                className={`text-sm rounded-lg px-3 py-2 border ${
                  flash.kind === "ok"
                    ? "text-green-300 bg-green-500/10 border-green-500/25"
                    : "text-red-300 bg-red-500/10 border-red-500/30"
                }`}
              >
                {flash.text}
              </p>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={exportVendorsCsv}
                disabled={pending.length + confirmed.length === 0}
                title="Download the vendor check-in list (tables, paid status, contact info)"
                className="retro-btn-outline text-xs px-4 py-2 whitespace-nowrap disabled:opacity-50"
              >
                ⬇ Vendors CSV
              </button>
              <button
                onClick={() => setBroadcastOpen(true)}
                className="retro-btn-outline text-xs px-4 py-2 whitespace-nowrap"
              >
                ✉ Email vendors
              </button>
              <button
                onClick={() => setArchiveOpen(true)}
                title="Release all current holds to start a fresh show"
                className="text-xs px-4 py-2 whitespace-nowrap rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 font-semibold hover:bg-red-500/25"
              >
                ↻ Start new show
              </button>
            </div>
          </div>

          {/* Which show everything below is about */}
          <div className="retro-panel p-4">
            <p className="pixel-eyebrow text-[#A855F7] mb-2.5" style={{ fontSize: 9 }}>Viewing show</p>
            <div role="group" aria-label="Choose which show to manage" className="flex flex-wrap gap-2">
              {SHOWS.map((sh) => {
                const on = sh.id === show.id;
                return (
                  <button
                    key={sh.id}
                    type="button"
                    onClick={() => setShowId(sh.id)}
                    aria-pressed={on}
                    className={`px-3.5 py-2 rounded-lg text-sm font-semibold transition-colors ${
                      on
                        ? "bg-[#A855F7] text-white"
                        : "bg-[#0B0713] border border-white/10 text-[#E5E7EB]/70 hover:text-white"
                    }`}
                  >
                    {sh.dateShort}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#E5E7EB]/40 mt-2.5">
              Every count, list and action on this page applies to{" "}
              <span className="text-[#E5E7EB]/70 font-semibold">{show.name}</span> only.
            </p>
          </div>

          {/* Countdown to show day */}
          <div className="retro-panel p-4 flex items-center justify-between gap-3">
            <div>
              <p className="pixel-eyebrow text-[#A855F7]" style={{ fontSize: 9 }}>Countdown</p>
              <p className="text-white mt-1">
                <span className="text-3xl font-black tabular-nums">{daysUntilShow}</span>{" "}
                <span className="text-sm text-[#E5E7EB]/70">
                  {daysUntilShow === 1 ? "day" : "days"} until the show
                </span>
              </p>
            </div>
            <p className="text-sm text-[#E5E7EB]/50 text-right shrink-0">{show.dateLabel}</p>
          </div>

          {/* Table counts (tables, not reservations) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat label="Available" value={String(availableTables)} />
            <Stat label="Pending" value={String(pendingTables)} />
            <Stat label="Sold" value={String(tablesSold)} />
            <Stat label="Inquiries" value={String(newInquiries.length)} />
          </div>

          {/* How full the floor is: sold + pending against the whole room. */}
          <div className="retro-panel p-4">
            <div className="flex items-baseline justify-between gap-3 mb-2.5">
              <p className="pixel-eyebrow text-[#E5E7EB]/40" style={{ fontSize: 9 }}>Floor sold</p>
              <p className="text-sm text-[#E5E7EB]/60">
                <span className="text-white font-bold tabular-nums">{tablesSold + pendingTables}</span>
                {" of "}
                <span className="tabular-nums">{BOOKABLE_TABLE_COUNT}</span> tables ·{" "}
                <span className="text-white font-bold tabular-nums">{soldPct}%</span>
              </p>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#0B0713] border border-white/10 overflow-hidden flex">
              <div className="h-full bg-[#6EE04A]" style={{ width: `${(tablesSold / BOOKABLE_TABLE_COUNT) * 100}%` }} />
              <div className="h-full bg-[#F97316]" style={{ width: `${(pendingTables / BOOKABLE_TABLE_COUNT) * 100}%` }} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2.5 text-xs text-[#E5E7EB]/50">
              <span><span className="inline-block w-2 h-2 rounded-sm bg-[#6EE04A] mr-1.5" />Sold {tablesSold}</span>
              <span><span className="inline-block w-2 h-2 rounded-sm bg-[#F97316] mr-1.5" />Pending {pendingTables}</span>
              <span><span className="inline-block w-2 h-2 rounded-sm bg-[#241C33] border border-white/15 mr-1.5" />Open {availableTables}</span>
              <span className="text-[#E5E7EB]/35">Tables are {formatUSD(tablePriceCentsFor(show))} right now</span>
            </div>
          </div>

          {/* Revenue by status — money collected (confirmed) vs money still owed
              (pending), with the source breakdown + projected total underneath. */}
          <div className="retro-panel p-4">
            <p className="pixel-eyebrow text-[#E5E7EB]/40 mb-3" style={{ fontSize: 9 }}>Revenue</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#0B0713] border border-[#6EE04A]/30 p-3.5">
                <p className="text-2xl sm:text-3xl font-black text-[#6EE04A] tabular-nums">{formatUSD(confirmedRevenue)}</p>
                <p className="pixel-eyebrow text-[#6EE04A]/70 mt-1" style={{ fontSize: 8 }}>Confirmed · in hand</p>
              </div>
              <div className="rounded-xl bg-[#0B0713] border border-[#F97316]/30 p-3.5">
                <p className="text-2xl sm:text-3xl font-black text-[#F97316] tabular-nums">{formatUSD(pendingRevenue)}</p>
                <p className="pixel-eyebrow text-[#F97316]/80 mt-1" style={{ fontSize: 8 }}>Pending · awaiting payment</p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 mt-3 pt-3 border-t border-white/10 text-center">
              <div>
                <p className="text-sm font-black text-white tabular-nums">{formatUSD(totalConfirmed)}</p>
                <p className="pixel-eyebrow text-[#E5E7EB]/40 mt-0.5" style={{ fontSize: 8 }}>Table fees (paid)</p>
              </div>
              <div>
                <p className="text-sm font-black text-white tabular-nums">{formatUSD(ticketRevenue)}</p>
                <p className="pixel-eyebrow text-[#E5E7EB]/40 mt-0.5" style={{ fontSize: 8 }}>Ticket sales</p>
              </div>
              <div>
                <p className="text-sm font-black text-[#F97316] tabular-nums">{formatUSD(pendingRevenue)}</p>
                <p className="pixel-eyebrow text-[#E5E7EB]/40 mt-0.5" style={{ fontSize: 8 }}>Table fees (pending)</p>
              </div>
            </div>
            <div className="flex items-baseline justify-between gap-3 mt-3 pt-3 border-t border-white/10">
              <p className="pixel-eyebrow text-[#E5E7EB]/40" style={{ fontSize: 8 }}>Projected (if all pending pays)</p>
              <p className="text-lg font-black text-[#FACC15] tabular-nums">{formatUSD(projectedTotal)}</p>
            </div>
          </div>

          <Section title={`Floor map — ${availableTables} of ${BOOKABLE_TABLE_COUNT} tables open`}>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <input
                value={mapSearch}
                onChange={(e) => setMapSearch(e.target.value)}
                placeholder="Search table # or vendor name…"
                className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl bg-[#0B0713] border border-white/10 text-white text-sm focus:outline-none focus:border-[#A855F7]/50"
              />
              {mapSearch.trim() && (
                <span className="text-xs text-[#A855F7] font-medium">{mapMatch.note}</span>
              )}
            </div>
            <p className="text-xs text-[#E5E7EB]/50 mb-1">
              Tap an <span className="text-[#B39B6E]">open</span> table to hold it (no vendor info needed).
              Tap a <span className="text-[#C99A1E]">held</span> / <span className="text-[#B4544B]">sold</span> table
              to confirm, release, or edit it.
            </p>
            <ExpoFloorMap status={statusMap} selected={mapMatch.set} onTableClick={(id) => setMapTable(id)} maxHeight="70vh" />
          </Section>

          <Section title={`Pending payment (${pending.length} ${pending.length === 1 ? "vendor" : "vendors"} · ${pendingTables} ${pendingTables === 1 ? "table" : "tables"})`}>
            {pending.length === 0 && <Empty>No pending requests.</Empty>}
            {pending.map((r) => (
              <ResRow key={r.id} r={r} busy={busy} onEdit={() => setEditRes(r)} onConfirm={() => act(r.resCode, "confirm")} onRelease={() => act(r.resCode, "release")} onToggleSpotlight={() => toggleSpotlight(r.resCode, !r.spotlightPosted)} />
            ))}
          </Section>

          <Section title={`Confirmed (${confirmed.length} ${confirmed.length === 1 ? "vendor" : "vendors"} · ${tablesSold} ${tablesSold === 1 ? "table" : "tables"})`}>
            {confirmed.length === 0 && <Empty>None yet.</Empty>}
            {confirmed.map((r) => (
              <ResRow
                key={r.id}
                r={r}
                busy={busy}
                onEdit={() => setEditRes(r)}
                onResend={() => resendEmail(r.resCode)}
                onToggleFeature={() => toggleFeature(r.resCode, !r.featured)}
                onToggleSpotlight={() => toggleSpotlight(r.resCode, !r.spotlightPosted)}
                onUnconfirm={() => act(r.resCode, "pending")}
                onRelease={() => act(r.resCode, "release")}
              />
            ))}
          </Section>

          <Section title={`Online tickets (${paidTickets.length} ${paidTickets.length === 1 ? "order" : "orders"})`}>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <Stat label="Orders" value={String(paidTickets.length)} />
              <Stat label="VIP" value={String(vipSold)} />
              <Stat label="General" value={String(gaSold)} />
              <Stat label="Entries" value={String(entriesTotal)} />
              <Stat label="Ticket $" value={formatUSD(ticketRevenue)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={ticketSearch}
                onChange={(e) => setTicketSearch(e.target.value)}
                placeholder="Search by name (door check-in)…"
                className="flex-1 min-w-[180px] px-3.5 py-2 rounded-xl bg-[#0B0713] border border-white/10 text-white text-sm focus:outline-none focus:border-[#A855F7]/50"
              />
              <button
                onClick={exportTicketsCsv}
                disabled={paidTickets.length === 0}
                className="px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-[#E5E7EB]/70 text-xs font-semibold hover:text-white disabled:opacity-50"
              >
                Export CSV
              </button>
              <button
                onClick={resetTickets}
                disabled={busy === "resettix"}
                title="Reset ticket counts to zero for a new show (tickets only — does not touch table holds)"
                className="px-3 py-2 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-semibold hover:bg-red-500/25 disabled:opacity-50"
              >
                {busy === "resettix" ? "Resetting…" : "↻ Reset counts"}
              </button>
            </div>
            {paidTickets.length === 0 && <Empty>No paid ticket orders yet.</Empty>}
            {paidTickets.length > 0 && ticketMatches.length === 0 && (
              <Empty>No matches for &ldquo;{ticketSearch}&rdquo;.</Empty>
            )}
            {ticketMatches.map((t) => (
              <div key={t.id} className="retro-panel p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-white">{t.name}</p>
                  <p className="text-xs text-[#E5E7EB]/50">
                    {t.phone}
                    {t.email ? ` · ${t.email}` : ""}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-2 text-[11px]">
                    {t.vipQty > 0 && (
                      <span className="px-2 py-0.5 rounded bg-[#FACC15]/15 border border-[#FACC15]/40 text-[#FACC15] font-bold">VIP × {t.vipQty}</span>
                    )}
                    {t.gaQty > 0 && (
                      <span className="px-2 py-0.5 rounded bg-[#A855F7]/15 border border-[#A855F7]/30 text-[#A855F7] font-bold">GA × {t.gaQty}</span>
                    )}
                    {t.extraEntries > 0 && (
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#E5E7EB]/70 font-bold">+{t.extraEntries} extra</span>
                    )}
                    <span className="px-2 py-0.5 rounded bg-[#A855F7]/10 border border-[#A855F7]/20 text-[#A855F7]">
                      {t.giveawayEntries} giveaway {t.giveawayEntries === 1 ? "entry" : "entries"}
                    </span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-bold text-white tabular-nums">{formatUSD(t.amountCents)}</p>
                  <p className="text-[11px] text-[#E5E7EB]/40 font-mono">{t.orderCode}</p>
                </div>
              </div>
            ))}
          </Section>

          <Section title={`Discount codes (${promoCodes.length})`}>
            <PromoManager codes={promoCodes} busy={busy} onCreate={createPromo} onAction={promoAction} />
          </Section>

          <Section title={`Vendor inquiries (${newInquiries.length})`}>
            {newInquiries.length === 0 && <Empty>No new inquiries.</Empty>}
            {newInquiries.map((i) => (
              <InquiryRow key={i.id} i={i} busy={busy} onArchive={() => archiveInquiry(i.id, "archived")} />
            ))}
          </Section>
        </div>
      )}

      {editRes && (
        <EditReservationModal
          res={editRes}
          onClose={() => setEditRes(null)}
          onSaved={async () => {
            setEditRes(null);
            await load();
          }}
        />
      )}

      {broadcastOpen && (
        <BroadcastModal
          showId={show.id}
          rows={rows}
          onClose={() => setBroadcastOpen(false)}
          onSent={(text, kind) => {
            setBroadcastOpen(false);
            setFlash({ text, kind });
          }}
        />
      )}

      {mapTable != null && (
        <TableActionModal
          tableId={mapTable}
          res={resForTable(mapTable)}
          busy={busy}
          onClose={() => setMapTable(null)}
          onHold={(label) => holdTable(mapTable, label)}
          onConfirm={async () => {
            const r = resForTable(mapTable);
            if (r) { await act(r.resCode, "confirm"); setMapTable(null); }
          }}
          onPending={async () => {
            const r = resForTable(mapTable);
            if (r) { await act(r.resCode, "pending"); setMapTable(null); }
          }}
          onRelease={async () => {
            const r = resForTable(mapTable);
            if (r) { await act(r.resCode, "release"); setMapTable(null); }
          }}
          onEdit={() => {
            const r = resForTable(mapTable);
            if (r) { setEditRes(r); setMapTable(null); }
          }}
        />
      )}

      {archiveOpen && (
        <ArchiveModal
          count={pending.length + confirmed.length}
          busy={busy === "archive"}
          onExport={exportVendorsCsv}
          onConfirm={archiveAll}
          onClose={() => setArchiveOpen(false)}
        />
      )}
    </main>
  );
}

function TableActionModal({
  tableId,
  res,
  busy,
  onClose,
  onHold,
  onConfirm,
  onPending,
  onRelease,
  onEdit,
}: {
  tableId: number;
  res?: AdminReservation;
  busy: string | null;
  onClose: () => void;
  onHold: (label: string) => void;
  onConfirm: () => void;
  onPending: () => void;
  onRelease: () => void;
  onEdit: () => void;
}) {
  const [label, setLabel] = useState("");
  const input =
    "w-full px-3.5 py-2.5 rounded-xl bg-[#0B0713] border border-white/10 text-white text-sm focus:outline-none focus:border-[#A855F7]/50";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm retro-panel p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-white">Table {tableId}</h3>
          <button onClick={onClose} className="text-[#E5E7EB]/40 hover:text-white text-sm">✕</button>
        </div>

        {!res && (
          <div className="space-y-3">
            <p className="text-sm text-[#E5E7EB]/60">This table is open. Put it on hold — you can add the vendor&apos;s details later.</p>
            <div>
              <label className="block text-xs font-medium text-[#E5E7EB]/60 mb-1.5">Label (optional)</label>
              <input className={input} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. vendor name or “Held”" />
            </div>
            <button onClick={() => onHold(label)} disabled={!!busy} className="retro-btn w-full">
              {busy === "hold" + tableId ? "Holding…" : "Hold this table"}
            </button>
          </div>
        )}

        {res && (
          <div className="space-y-3">
            <div>
              <p className="font-bold text-white">{res.business}</p>
              <p className="text-xs text-[#E5E7EB]/50">
                {res.status === "confirmed" ? "Confirmed (paid)" : "Held — pending"}
                {res.email ? ` · ${res.email}` : ""}
                {res.tables.length > 1 ? ` · tables ${[...res.tables].sort((a, b) => a - b).join(", ")}` : ""}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              {res.status === "pending" && (
                <button onClick={onConfirm} disabled={!!busy} className="px-3 py-2 rounded-lg bg-green-500/20 border border-green-500/40 text-green-300 text-sm font-semibold hover:bg-green-500/30 disabled:opacity-50">
                  Confirm paid
                </button>
              )}
              {res.status === "confirmed" && (
                <button onClick={onPending} disabled={!!busy} className="px-3 py-2 rounded-lg bg-[#FACC15]/15 border border-[#FACC15]/40 text-[#FACC15] text-sm font-semibold hover:bg-[#FACC15]/25 disabled:opacity-50">
                  ↩ Move to pending
                </button>
              )}
              <button onClick={onEdit} disabled={!!busy} className="px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-[#E5E7EB]/80 text-sm font-semibold hover:text-white disabled:opacity-50">
                Edit details
              </button>
              <button onClick={onRelease} disabled={!!busy} className="px-3 py-2 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-sm font-semibold hover:bg-red-500/25 disabled:opacity-50">
                Release table{res.tables.length > 1 ? "s" : ""}
              </button>
            </div>
            {res.tables.length > 1 && (
              <p className="text-[11px] text-[#E5E7EB]/40">Note: this vendor holds {res.tables.length} tables — actions apply to the whole reservation.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ArchiveModal({
  count,
  busy,
  onExport,
  onConfirm,
  onClose,
}: {
  count: number;
  busy: boolean;
  onExport: () => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [confirmText, setConfirmText] = useState("");
  const input =
    "w-full px-3.5 py-2.5 rounded-xl bg-[#0B0713] border border-white/10 text-white text-sm focus:outline-none focus:border-[#A855F7]/50";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md retro-panel p-6">
        <h3 className="font-bold text-white mb-2">Start a new show</h3>
        <p className="text-sm text-[#E5E7EB]/70 leading-relaxed mb-3">
          This releases all <b className="text-white">{count}</b> current hold(s)/booking(s) so the floor map
          starts empty, AND resets the online-ticket counts to zero for the new show. All rows stay in the
          database as records — they just come off the map, lists, and totals.
          <b className="text-[#FACC15]"> Export the vendor list first</b> so you keep this show&apos;s records.
        </p>
        <button onClick={onExport} className="retro-btn-outline text-xs px-4 py-2 mb-4">⬇ Export Vendors CSV first</button>
        <label className="block text-xs font-medium text-[#E5E7EB]/60 mb-1.5">Type CLEAR to confirm</label>
        <input className={input} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="CLEAR" />
        <div className="flex gap-2 mt-5">
          <button
            onClick={onConfirm}
            disabled={busy || confirmText.trim().toUpperCase() !== "CLEAR"}
            className="flex-1 px-3 py-2.5 rounded-lg bg-red-500/20 border border-red-500/40 text-red-300 font-semibold hover:bg-red-500/30 disabled:opacity-40"
          >
            {busy ? "Clearing…" : `Release all ${count} & start fresh`}
          </button>
          <button onClick={onClose} className="retro-btn-outline">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function promoDesc(p: AdminPromo): string {
  if (p.type === "percent") return `${p.value}% off order`;
  if (p.type === "table_price") return `${formatUSD(p.value)} per table`;
  return `${formatUSD(p.value)} off order`;
}

function PromoManager({
  codes,
  busy,
  onCreate,
  onAction,
}: {
  codes: AdminPromo[];
  busy: string | null;
  onCreate: (p: { code: string; type: string; value: number; label: string; maxUses: number | null }) => Promise<boolean>;
  onAction: (code: string, action: "activate" | "deactivate" | "delete") => void;
}) {
  const [code, setCode] = useState("");
  const [type, setType] = useState<"table_price" | "fixed" | "percent">("table_price");
  const [amount, setAmount] = useState(""); // dollars (table_price/fixed) or percent
  const [maxUses, setMaxUses] = useState("");
  const [label, setLabel] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const input =
    "w-full px-3 py-2 rounded-lg bg-[#0B0713] border border-white/10 text-white text-sm focus:outline-none focus:border-[#A855F7]/50";

  const submit = async () => {
    setErr(null);
    if (!/^[A-Za-z0-9]{2,32}$/.test(code.trim())) return setErr("Code must be 2–32 letters/numbers.");
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return setErr("Enter a discount amount.");
    if (type === "percent" && n > 100) return setErr("Percent can't exceed 100.");
    // fixed / table_price entered in dollars -> cents; percent stays whole.
    const value = type === "percent" ? Math.round(n) : Math.round(n * 100);
    const mu = maxUses.trim() === "" ? null : Math.max(1, Math.floor(Number(maxUses)));
    const ok = await onCreate({ code: code.trim().toUpperCase(), type, value, label: label.trim(), maxUses: mu });
    if (ok) { setCode(""); setAmount(""); setMaxUses(""); setLabel(""); }
  };

  const amountLabel = type === "percent" ? "Percent off" : type === "table_price" ? "Price per table ($)" : "Amount off ($)";

  return (
    <div className="space-y-4">
      {/* Create form */}
      <div className="retro-panel p-4 space-y-3">
        <p className="text-sm font-bold text-white">Create a code</p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[#E5E7EB]/60 mb-1">Code</label>
            <input className={input} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. LOCAL10" />
          </div>
          <div>
            <label className="block text-xs text-[#E5E7EB]/60 mb-1">Discount type</label>
            <select className={input} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              <option value="table_price">Set price per table ($)</option>
              <option value="fixed">$ off the whole order</option>
              <option value="percent">% off the whole order</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-[#E5E7EB]/60 mb-1">{amountLabel}</label>
            <input className={input} type="number" min="0" step={type === "percent" ? "1" : "0.01"} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={type === "percent" ? "e.g. 15" : "e.g. 85"} />
          </div>
          <div>
            <label className="block text-xs text-[#E5E7EB]/60 mb-1">Max uses (blank = unlimited)</label>
            <input className={input} type="number" min="1" step="1" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="e.g. 10" />
          </div>
        </div>
        <div>
          <label className="block text-xs text-[#E5E7EB]/60 mb-1">Label (shown in the cart; optional)</label>
          <input className={input} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Local vendor discount" />
        </div>
        {err && <p className="text-sm text-red-400">{err}</p>}
        <button onClick={submit} disabled={busy === "createpromo"} className="retro-btn text-xs px-4 py-2 disabled:opacity-50">
          {busy === "createpromo" ? "Creating…" : "Create code"}
        </button>
      </div>

      {/* Existing codes */}
      {codes.length === 0 && <Empty>No discount codes yet.</Empty>}
      {codes.map((p) => (
        <div key={p.code} className="retro-panel p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-bold text-white font-mono">
              {p.code}{" "}
              {!p.active && <span className="text-[11px] font-sans text-[#E5E7EB]/40">(disabled)</span>}
            </p>
            <p className="text-xs text-[#E5E7EB]/55">
              {promoDesc(p)} · used {p.used}
              {p.maxUses != null ? ` of ${p.maxUses}` : " (unlimited)"}
              {p.remaining != null ? ` · ${p.remaining} left` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 justify-end">
            <button
              onClick={() => onAction(p.code, p.active ? "deactivate" : "activate")}
              disabled={!!busy}
              className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[#E5E7EB]/70 text-xs font-semibold hover:text-white disabled:opacity-50"
            >
              {p.active ? "Disable" : "Enable"}
            </button>
            <button
              onClick={() => onAction(p.code, "delete")}
              disabled={!!busy}
              className="px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-semibold hover:bg-red-500/25 disabled:opacity-50"
            >
              Delete
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="retro-panel p-4 text-center">
      <p className="text-xl font-black text-white tabular-nums">{value}</p>
      <p className="pixel-eyebrow text-[#E5E7EB]/40 mt-1" style={{ fontSize: 8 }}>{label}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="pixel-eyebrow text-[#A855F7] mb-3">{title}</h2>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-[#E5E7EB]/40">{children}</p>;
}

function InquiryRow({
  i,
  busy,
  onArchive,
}: {
  i: AdminInquiry;
  busy: string | null;
  onArchive: () => void;
}) {
  return (
    <div className="retro-panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold text-white">
            {i.business || "(no business name)"}
            {i.tablesRequested ? ` · ${i.tablesRequested} table(s)` : ""}
          </p>
          <p className="text-xs text-[#E5E7EB]/50">
            {i.contactName ? `${i.contactName} · ` : ""}
            <a href={`mailto:${i.email}`} className="text-[#A855F7] hover:underline">{i.email}</a>
            {i.phone ? ` · ${i.phone}` : ""}
          </p>
          {(i.website || i.social) && (
            <p className="text-xs text-[#E5E7EB]/40 mt-0.5">
              {i.website ? i.website : ""}
              {i.website && i.social ? " · " : ""}
              {i.social ? i.social : ""}
            </p>
          )}
          {i.products.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {i.products.map((p) => (
                <span key={p} className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[11px] text-[#E5E7EB]/60">
                  {p}
                </span>
              ))}
            </div>
          )}
          {i.notes && <p className="text-xs text-[#E5E7EB]/55 mt-2 italic">“{i.notes}”</p>}
        </div>
        <div className="text-right shrink-0">
          <p className="text-[11px] text-[#E5E7EB]/40">
            {new Date(i.createdAt).toLocaleDateString()}
          </p>
          <button
            onClick={onArchive}
            disabled={!!busy}
            className="mt-2 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[#E5E7EB]/70 text-xs font-semibold hover:text-white disabled:opacity-50"
          >
            Archive
          </button>
        </div>
      </div>
    </div>
  );
}

function ResRow({
  r,
  busy,
  onConfirm,
  onRelease,
  onEdit,
  onResend,
  onToggleFeature,
  onToggleSpotlight,
  onUnconfirm,
}: {
  r: AdminReservation;
  busy: string | null;
  onConfirm?: () => void;
  onRelease?: () => void;
  onEdit?: () => void;
  onResend?: () => void;
  onToggleFeature?: () => void;
  onToggleSpotlight?: () => void;
  onUnconfirm?: () => void;
}) {
  return (
    <div className="retro-panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold text-white">{r.business}</p>
          <p className="text-xs text-[#E5E7EB]/50">
            {[r.firstName, r.lastName].filter(Boolean).join(" ")} · {r.email}
            {r.phone ? ` · ${r.phone}` : ""}
          </p>
          <p className="text-xs text-[#E5E7EB]/40 mt-0.5">
            {r.category ?? "—"}
            {r.instagram ? ` · ${r.instagram}` : ""}
            {r.promoCode ? ` · code ${r.promoCode}` : ""}
          </p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {r.tables.map((t) => {
              const stranded = !getTable(t) || SEATING_TABLES.includes(t);
              return (
                <span
                  key={t}
                  className={
                    stranded
                      ? "px-2 py-0.5 rounded bg-red-500/15 border border-red-500/40 text-[11px] font-bold text-red-300"
                      : "px-2 py-0.5 rounded bg-[#A855F7]/15 border border-[#A855F7]/30 text-[11px] font-bold text-[#A855F7]"
                  }
                >
                  {t}
                  {stranded ? " ⚠" : ""}
                </span>
              );
            })}
          </div>
          {r.tables.some((t) => !getTable(t) || SEATING_TABLES.includes(t)) && (
            <p className="text-[11px] text-red-300/80 mt-1">
              ⚠ On a table that no longer exists in the new layout — use Edit to reassign.
            </p>
          )}
          {onToggleSpotlight && (
            <label className="inline-flex items-center gap-2 mt-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={r.spotlightPosted}
                disabled={busy === r.resCode + "spotlight"}
                onChange={onToggleSpotlight}
                className="h-4 w-4 rounded border-white/20 bg-[#0B0713] accent-[#A855F7] cursor-pointer"
              />
              <span className={`text-xs font-medium ${r.spotlightPosted ? "text-[#6EE04A]" : "text-[#E5E7EB]/55"}`}>
                {busy === r.resCode + "spotlight"
                  ? "Saving…"
                  : r.spotlightPosted
                  ? "📸 IG spotlight posted"
                  : "IG spotlight posted?"}
              </span>
            </label>
          )}
        </div>
        <div className="text-right shrink-0">
          <p className="font-bold text-white tabular-nums">{formatUSD(r.amountCents)}</p>
          <p className="text-[11px] text-[#E5E7EB]/40 font-mono">{r.resCode}</p>
          <div className="flex flex-wrap gap-2 mt-2 justify-end">
            {onToggleFeature && (
              <button
                onClick={onToggleFeature}
                disabled={!!busy}
                title={r.featured ? "Featured on homepage — click to remove" : "Feature this vendor on the homepage"}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border disabled:opacity-50 transition-colors ${
                  r.featured
                    ? "bg-[#FACC15]/20 border-[#FACC15]/50 text-[#FACC15]"
                    : "bg-white/5 border-white/10 text-[#E5E7EB]/70 hover:text-white"
                }`}
              >
                {busy === r.resCode + "feature" ? "…" : r.featured ? "★ Featured" : "☆ Feature"}
              </button>
            )}
            {onEdit && (
              <button
                onClick={onEdit}
                disabled={!!busy}
                className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[#E5E7EB]/70 text-xs font-semibold hover:text-white disabled:opacity-50"
              >
                Edit
              </button>
            )}
            {onConfirm && (
              <button
                onClick={onConfirm}
                disabled={!!busy}
                className="px-3 py-1.5 rounded-lg bg-green-500/20 border border-green-500/40 text-green-300 text-xs font-semibold hover:bg-green-500/30 disabled:opacity-50"
              >
                Confirm paid
              </button>
            )}
            {onResend && (
              <button
                onClick={onResend}
                disabled={!!busy}
                className="px-3 py-1.5 rounded-lg bg-[#A855F7]/15 border border-[#A855F7]/30 text-[#A855F7] text-xs font-semibold hover:bg-[#A855F7]/25 disabled:opacity-50"
              >
                {busy === r.resCode + "resend" ? "Sending…" : "Resend email"}
              </button>
            )}
            {onUnconfirm && (
              <button
                onClick={onUnconfirm}
                disabled={!!busy}
                title="Move back to pending payment"
                className="px-3 py-1.5 rounded-lg bg-[#FACC15]/15 border border-[#FACC15]/40 text-[#FACC15] text-xs font-semibold hover:bg-[#FACC15]/25 disabled:opacity-50"
              >
                {busy === r.resCode + "pending" ? "…" : "↩ Pending"}
              </button>
            )}
            {onRelease && (
              <button
                onClick={onRelease}
                disabled={!!busy}
                title={onUnconfirm ? "Cancel this reservation and free the table(s)" : "Release the held table(s)"}
                className="px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-semibold hover:bg-red-500/25 disabled:opacity-50"
              >
                {onUnconfirm ? "Cancel" : "Release"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function EditField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-[#E5E7EB]/60 mb-1.5">{label}</label>
      {children}
    </div>
  );
}

function EditReservationModal({
  res,
  onClose,
  onSaved,
}: {
  res: AdminReservation;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    business: res.business ?? "",
    instagram: res.instagram ?? "",
    firstName: res.firstName ?? "",
    lastName: res.lastName ?? "",
    email: res.email ?? "",
    phone: res.phone ?? "",
    category: res.category ?? "",
    photo: res.photo ?? "",
    amountPaid: res.amountCents != null ? (res.amountCents / 100).toString() : "",
    tables: res.tables.join(", "),
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const set =
    (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value }));

  // Downscale an admin-uploaded vendor logo to a ~200px square JPEG data URL
  // (same treatment as the vendor's own checkout upload) so it renders on the map.
  const onPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    fileToLogoDataUrl(file)
      .then((photo) => setForm((f) => ({ ...f, photo })))
      .catch(() => {});
  };

  const save = async () => {
    if (!form.business.trim()) {
      setErr("Business name can't be empty.");
      return;
    }
    // Amount collected (dollars -> cents). Blank = leave unchanged.
    let amountCents: number | undefined;
    if (form.amountPaid.trim() !== "") {
      const dollars = Number(form.amountPaid);
      if (!Number.isFinite(dollars) || dollars < 0) {
        setErr("Amount paid must be a positive number.");
        return;
      }
      amountCents = Math.round(dollars * 100);
    }
    // Table numbers.
    const parsedTables = form.tables
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !Number.isNaN(n));
    if (parsedTables.length === 0) {
      setErr("Enter at least one table number.");
      return;
    }

    setSaving(true);
    setErr(null);

    // 1) Vendor info + amount.
    const fields: Record<string, unknown> = {
      business: form.business,
      instagram: form.instagram,
      firstName: form.firstName,
      lastName: form.lastName,
      email: form.email,
      phone: form.phone,
      category: form.category,
      photo: form.photo,
    };
    if (amountCents !== undefined) fields.amountCents = amountCents;

    const r = await fetch("/api/admin/reservations/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resCode: res.resCode, fields }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      setErr(j.error === "business_required" ? "Business name can't be empty." : "Couldn't save — try again.");
      setSaving(false);
      return;
    }

    // 2) Table reassignment (only if changed).
    const origTables = [...res.tables].sort((a, b) => a - b).join(",");
    const nextTables = [...parsedTables].sort((a, b) => a - b).join(",");
    if (origTables !== nextTables) {
      const t = await fetch("/api/admin/reservations/tables", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resCode: res.resCode, tables: parsedTables }),
      });
      if (!t.ok) {
        const j = await t.json().catch(() => ({}));
        if (j.error === "conflict") {
          setErr(`Table(s) ${(j.tables ?? []).join(", ")} are already taken or blocked. Vendor info was saved; the table move was not.`);
        } else {
          setErr(
            typeof j.error === "string" && j.error
              ? `Vendor info saved, but the table move failed: ${j.error}`
              : "Vendor info saved, but the table move failed."
          );
        }
        setSaving(false);
        return;
      }
    }

    onSaved();
  };

  const input =
    "w-full px-3.5 py-2.5 rounded-xl bg-[#0B0713] border border-white/10 text-white text-sm focus:outline-none focus:border-[#A855F7]/50";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto retro-panel p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-white">Edit reservation</h3>
          <span className="text-[11px] font-mono text-[#E5E7EB]/40">{res.resCode}</span>
        </div>
        <div className="space-y-3">
          <EditField label="Table image (logo shown on the map)">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#0B0713] border border-white/10 flex items-center justify-center shrink-0">
                {form.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={form.photo} alt="Vendor" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-[10px] text-[#E5E7EB]/30 text-center px-1">No image</span>
                )}
              </div>
              <div className="min-w-0">
                <input ref={fileRef} type="file" accept="image/*" onChange={onPhoto} className="hidden" />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B0713] border border-white/10 text-[#E5E7EB]/80 hover:text-white hover:border-[#A855F7]/40 transition-colors text-xs font-medium"
                  >
                    {form.photo ? "Change image" : "Upload image"}
                  </button>
                  {form.photo && (
                    <button
                      type="button"
                      onClick={() =>
                        saveImageDataUrl(
                          form.photo,
                          `${(form.business || "vendor").replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "vendor"}-logo`
                        )
                      }
                      className="text-xs text-[#A855F7] hover:underline"
                    >
                      Save image
                    </button>
                  )}
                  {form.photo && (
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, photo: "" }))}
                      className="text-xs text-[#E5E7EB]/40 hover:text-red-400 transition-colors"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[#E5E7EB]/40 mt-1.5 leading-snug">
                  Replaces the table number on the map. A square logo works best.
                </p>
              </div>
            </div>
          </EditField>
          <EditField label="Business name (shown on the map)">
            <input className={input} value={form.business} onChange={set("business")} />
          </EditField>
          <EditField label="Instagram">
            <input className={input} value={form.instagram} onChange={set("instagram")} placeholder="@handle" />
          </EditField>
          <div className="grid grid-cols-2 gap-3">
            <EditField label="First name">
              <input className={input} value={form.firstName} onChange={set("firstName")} />
            </EditField>
            <EditField label="Last name">
              <input className={input} value={form.lastName} onChange={set("lastName")} />
            </EditField>
          </div>
          <EditField label="Email">
            <input className={input} type="email" value={form.email} onChange={set("email")} />
          </EditField>
          <EditField label="Phone">
            <input className={input} value={form.phone} onChange={set("phone")} />
          </EditField>
          <EditField label="Category">
            <input className={input} value={form.category} onChange={set("category")} />
          </EditField>
          <div className="grid grid-cols-2 gap-3">
            <EditField label="Amount paid ($)">
              <input
                className={input}
                type="number"
                min="0"
                step="0.01"
                value={form.amountPaid}
                onChange={set("amountPaid")}
                placeholder="e.g. 85"
              />
            </EditField>
            <EditField label="Table number(s)">
              <input
                className={input}
                value={form.tables}
                onChange={set("tables")}
                placeholder="e.g. 45, 46"
              />
            </EditField>
          </div>
          <p className="text-[11px] text-[#E5E7EB]/40 -mt-1">
            Comma-separate multiple tables. Changing these moves the vendor on the public map.
          </p>
        </div>
        {err && <p className="text-sm text-red-400 mt-3">{err}</p>}
        <div className="flex gap-2 mt-5">
          <button onClick={save} disabled={saving} className="retro-btn flex-1">
            {saving ? "Saving…" : "Save changes"}
          </button>
          <button onClick={onClose} className="retro-btn-outline">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function BroadcastModal({
  rows,
  showId,
  onClose,
  onSent,
}: {
  rows: AdminReservation[];
  /** Only this show's vendors are mailed. */
  showId: string;
  onClose: () => void;
  onSent: (msg: string, kind: "ok" | "error") => void;
}) {
  const [toConfirmed, setToConfirmed] = useState(true);
  const [toPending, setToPending] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [attach, setAttach] = useState<{ filename: string; content: string } | null>(null);
  const attachRef = useRef<HTMLInputElement>(null);

  const onAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setAttach({ filename: file.name, content: dataUrl.split(",")[1] ?? "" });
    };
    reader.readAsDataURL(file);
  };

  const statuses = [
    ...(toConfirmed ? ["confirmed"] : []),
    ...(toPending ? ["pending"] : []),
  ];

  // Distinct recipients (by email) across the selected groups.
  const recipientCount = (() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (statuses.includes(r.status) && r.email) set.add(r.email.toLowerCase());
    }
    return set.size;
  })();

  const send = async () => {
    setErr(null);
    if (statuses.length === 0) return setErr("Pick at least one group to send to.");
    if (!subject.trim() || !message.trim()) return setErr("Add a subject and a message.");
    if (recipientCount === 0) return setErr("No vendors match the selected groups yet.");
    if (attach && attach.content.length > 3_500_000)
      return setErr("That image is too large — please use one under ~2.5MB.");
    setSending(true);
    try {
      const res = await fetch("/api/admin/broadcast", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: showId, statuses, subject, message, attachment: attach }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const map: Record<string, string> = {
          email_not_configured: "Email isn't set up on the server (RESEND_API_KEY missing).",
          not_configured: "Backend isn't configured.",
          no_recipients_selected: "Pick at least one group to send to.",
          subject_and_message_required: "Add a subject and a message.",
          attachment_too_large: "That image is too large — please use one under ~2.5MB.",
        };
        setErr(map[j.error as string] ?? "Couldn't send — try again.");
        setSending(false);
        return;
      }
      // A 200 can still mean every message was rejected (batch errored) — treat
      // a total failure as an error and keep the modal open.
      if (j.total > 0 && j.sent === 0) {
        setErr(`Couldn't send — all ${j.total} failed. Check the email setup and try again.`);
        setSending(false);
        return;
      }
      const failNote = j.failed ? `, ${j.failed} failed` : "";
      onSent(`Sent to ${j.sent} of ${j.total} vendor(s)${failNote}.`, j.failed ? "error" : "ok");
    } catch {
      setErr("Couldn't send — try again.");
      setSending(false);
    }
  };

  const input =
    "w-full px-3.5 py-2.5 rounded-xl bg-[#0B0713] border border-white/10 text-white text-sm focus:outline-none focus:border-[#A855F7]/50";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto retro-panel p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-white">Email vendors</h3>
          <button onClick={onClose} className="text-[#E5E7EB]/40 hover:text-white text-sm">✕</button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#E5E7EB]/60 mb-2">Send to</label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setToConfirmed((v) => !v)}
                className={`flex-1 px-3 py-2 rounded-lg border text-xs font-semibold ${
                  toConfirmed
                    ? "bg-[#A855F7]/20 border-[#A855F7]/50 text-white"
                    : "bg-white/5 border-white/10 text-[#E5E7EB]/60"
                }`}
              >
                Confirmed ({rows.filter((r) => r.status === "confirmed").length})
              </button>
              <button
                type="button"
                onClick={() => setToPending((v) => !v)}
                className={`flex-1 px-3 py-2 rounded-lg border text-xs font-semibold ${
                  toPending
                    ? "bg-[#A855F7]/20 border-[#A855F7]/50 text-white"
                    : "bg-white/5 border-white/10 text-[#E5E7EB]/60"
                }`}
              >
                Pending ({rows.filter((r) => r.status === "pending").length})
              </button>
            </div>
            <p className="text-[11px] text-[#E5E7EB]/40 mt-2">
              {recipientCount} unique recipient{recipientCount === 1 ? "" : "s"} · each gets their own private email.
            </p>
          </div>

          <EditField label="Subject">
            <input className={input} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="An update from the 940 Collector's Expo" />
          </EditField>

          <EditField label="Message">
            <textarea
              className={`${input} min-h-[150px] resize-y`}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={"Hey! Quick update for our vendors…\n\nLinks (https://…) become clickable. Blank lines start new paragraphs."}
            />
          </EditField>

          <EditField label="Attach an image (optional)">
            <input ref={attachRef} type="file" accept="image/*" onChange={onAttach} className="hidden" />
            {attach ? (
              <div className="flex items-center gap-3 text-sm">
                <span className="text-[#E5E7EB]/80 truncate">📎 {attach.filename}</span>
                <button type="button" onClick={() => setAttach(null)} className="text-xs text-[#E5E7EB]/40 hover:text-red-400 shrink-0">
                  Remove
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => attachRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B0713] border border-white/10 text-[#E5E7EB]/80 hover:text-white hover:border-[#A855F7]/40 text-xs font-medium"
              >
                Choose image
              </button>
            )}
            <p className="text-[11px] text-[#E5E7EB]/40 mt-1.5 leading-snug">
              Attaches to the email (e.g. a flyer). Keep it under ~2.5MB. Attaching sends individually,
              so a large list takes a little longer.
            </p>
          </EditField>

          <p className="text-[11px] text-[#E5E7EB]/40">
            Sent from your branded address with the 940 Collector&apos;s Expo header. Heads up: the free
            Resend tier caps at 100 emails/day — shared with automatic confirmation emails — so a large
            blast can use up the day&apos;s quota.
          </p>
        </div>

        {err && <p className="text-sm text-red-400 mt-3">{err}</p>}

        <div className="flex gap-2 mt-5">
          <button onClick={send} disabled={sending} className="retro-btn flex-1">
            {sending ? "Sending…" : `Send${recipientCount ? ` to ${recipientCount}` : ""}`}
          </button>
          <button onClick={onClose} className="retro-btn-outline">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
