// The shows we are selling tables for.
//
// Everything show-specific lives here: dates, pricing, and whether booking is
// open. The floor plan itself does NOT — both shows are the same room and the
// same 100-table layout, so that stays in app/reserve/tables.ts and is shared.
//
// `id` is the stable key used as event_id in the database, in URLs
// (/reserve?show=mar-2027) and in the admin switcher. Never change an id once
// a show has taken a booking; add a new show instead.

export interface ShowConfig {
  id: string;
  name: string; // short label for switchers, e.g. "March 2027"
  startIso: string;
  endIso: string;
  dateLabel: string; // "March 27, 2027"
  dateShort: string; // "Mar 27, 2027"
  hoursLabel: string;
  vipLabel: string;
  vendorSetupLabel: string;
  venueName: string;
  /** Tables cost this much until earlyBirdEndsIso, then standardPriceCents. */
  earlyBirdPriceCents: number;
  standardPriceCents: number;
  /** null = no early-bird window; the standard price applies throughout. */
  earlyBirdEndsIso: string | null;
  /** false hides the show from vendors entirely (still visible in admin). */
  bookingOpen: boolean;
}

// Wichita Falls is US Central: CST (-06:00) in winter, CDT (-05:00) from the
// second Sunday in March. 27 March 2027 is after that switch, so it is -05:00.
export const SHOWS: ShowConfig[] = [
  {
    id: "jan-2027",
    name: "January 2027",
    startIso: "2027-01-23T09:00:00-06:00",
    endIso: "2027-01-23T18:00:00-06:00",
    dateLabel: "January 23, 2027",
    dateShort: "Jan 23, 2027",
    hoursLabel: "10 AM – 6 PM",
    vipLabel: "VIP early access at 9 AM",
    vendorSetupLabel: "7:30 AM – 10 AM",
    venueName: "Ray Clymer Exhibit Hall",
    earlyBirdPriceCents: 7500,
    standardPriceCents: 9000,
    earlyBirdEndsIso: "2026-12-20T23:59:59-06:00",
    bookingOpen: true,
  },
  {
    id: "mar-2027",
    name: "March 2027",
    startIso: "2027-03-27T09:00:00-05:00",
    endIso: "2027-03-27T18:00:00-05:00",
    dateLabel: "March 27, 2027",
    dateShort: "Mar 27, 2027",
    hoursLabel: "10 AM – 6 PM",
    vipLabel: "VIP early access at 9 AM",
    vendorSetupLabel: "7:30 AM – 10 AM",
    venueName: "Ray Clymer Exhibit Hall",
    earlyBirdPriceCents: 7500,
    standardPriceCents: 9000,
    // Early access for vendors who book well ahead; revisit nearer the time.
    earlyBirdEndsIso: "2027-01-31T23:59:59-06:00",
    bookingOpen: true,
  },
];

export const SHOW_IDS = SHOWS.map((s) => s.id);

export function getShow(id: string | null | undefined): ShowConfig | undefined {
  if (!id) return undefined;
  return SHOWS.find((s) => s.id === id);
}

/** Throws rather than guessing — callers that write to the DB must be sure. */
export function requireShow(id: string | null | undefined): ShowConfig {
  const s = getShow(id);
  if (!s) throw new Error(`Unknown show: ${id ?? "(none)"}`);
  return s;
}

export function showsByDate(): ShowConfig[] {
  return [...SHOWS].sort(
    (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime()
  );
}

/** Shows that have not finished yet, soonest first. */
export function upcomingShows(now: Date = new Date()): ShowConfig[] {
  return showsByDate().filter((s) => new Date(s.endIso).getTime() >= now.getTime());
}

/**
 * The show the site leads with: the next one still to happen, or the last one
 * on the books once they have all passed, so nothing ever renders undefined.
 */
export function currentShow(now: Date = new Date()): ShowConfig {
  const next = upcomingShows(now)[0];
  if (next) return next;
  const all = showsByDate();
  return all[all.length - 1];
}

/** Shows a vendor may book right now. */
export function bookableShows(now: Date = new Date()): ShowConfig[] {
  return upcomingShows(now).filter((s) => s.bookingOpen);
}

/** Resolves a ?show= value to a real show, falling back to the current one. */
export function resolveShow(id: string | null | undefined, now: Date = new Date()): ShowConfig {
  return getShow(id) ?? currentShow(now);
}

export function daysUntil(show: ShowConfig, now: Date = new Date()): number {
  const ms = new Date(show.startIso).getTime() - now.getTime();
  return Math.ceil(ms / 86_400_000);
}

export function isEarlyBirdFor(show: ShowConfig, now: Date = new Date()): boolean {
  if (!show.earlyBirdEndsIso) return false;
  return now.getTime() < new Date(show.earlyBirdEndsIso).getTime();
}

/** What one 8' table sells for at this show right now. */
export function tablePriceCentsFor(show: ShowConfig, now: Date = new Date()): number {
  return isEarlyBirdFor(show, now) ? show.earlyBirdPriceCents : show.standardPriceCents;
}

export function earlyBirdSavingCentsFor(show: ShowConfig): number {
  return Math.max(0, show.standardPriceCents - show.earlyBirdPriceCents);
}

export function dayLabelFor(show: ShowConfig): string {
  return new Date(show.startIso).toLocaleDateString("en-US", {
    weekday: "long",
    timeZone: "America/Chicago",
  });
}
