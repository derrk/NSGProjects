// 940 Collector Expo — vendor table layout, pricing config, and pricing engine.
// Layout + adjacency are authoritative spec data (do NOT infer from coordinates).
// Coordinates are percentages of the 900 x 1120 floor-plan reference, so the
// map stays responsive.

export type TableType = "standard" | "endcap";

// Location groups on the floor plan. The main entrance is the bank of doors at
// the TOP of the plan, so numbering runs top to bottom throughout: #1 on each
// wall is nearest the doors, and Center 1 is the island closest to them.
export type TableGroup =
  | "left-wall"
  | "right-wall"
  | "center-1"
  | "center-2"
  | "center-3"
  | "center-4";
export type TableStatus = "available" | "selected" | "held" | "reserved" | "blocked";

// A reservation is "pending" once submitted (held awaiting Zelle payment) and
// "confirmed" once the organizer verifies payment and locks in the table(s).
export type ReservationStatus = "pending" | "confirmed";

// A vendor's public profile, captured at checkout and shown on the map.
export interface VendorProfile {
  resId: string; // groups all tables in one reservation
  status: ReservationStatus;
  business: string;
  instagram?: string; // optional
  bio?: string; // short description for vendor highlights
  email: string; // confirmation + future updates
  photo?: string; // downscaled data URL shown on the map in place of the number
  firstName?: string;
  lastName?: string;
  phone?: string;
  category?: string;
  amountCents?: number; // amount owed via Zelle for this reservation
}

export interface TableDef {
  id: number;
  zone: string; // human label shown in the cart, e.g. "Center 3"
  group: TableGroup; // machine key used for the map legend + list view
  x: number; // % of canvas width
  y: number; // % of canvas height
  w: number;
  h: number;
  orientation: "horizontal" | "vertical";
  lengthFt: number;
  depthFt: number;
  tableType: TableType;
  bundleEligible: boolean;
  adjacentTableIds: number[];
  shape?: "rect" | "round";
  category?: "vendor";
}

// Matches the floor-plan reference drawing (its margins and the inventory panel
// cropped off), so a percentage coordinate maps back to its source pixel.
export const CANVAS = { w: 900, h: 1120 };

// ---------------------------------------------------------------------------
// Admin-configurable event settings (edit here until an admin UI/DB exists).
// ---------------------------------------------------------------------------
export const EVENT = {
  name: "940 Collector Expo",
  venueName: "Ray Clymer Exhibit Hall",
  roomFt: { w: 90, h: 42 },
  // --- Early-bird pricing -------------------------------------------------
  // The price rises on its own at the deadline: no deploy needed. The SERVER
  // recomputes every total from these values when a hold is created, so a page
  // left open past the deadline cannot still buy at the early-bird price.
  earlyBirdPriceCents: 7500, // $75 per 8' table while the early bird runs
  standardPriceCents: 9000, // $90 per 8' table once it ends
  // Sunday 20 Dec, end of day. Short first window; revisit after week one.
  // This is a real deadline, not a display: at this moment every quote and
  // every new hold becomes $90 on its own. Moving it later is fine — vendors
  // who already booked keep the price they paid — but while it reads this
  // date the price really does rise here.
  earlyBirdEndsIso: "2026-12-20T23:59:59-06:00", // Wichita Falls is CST in winter
  endcapPriceCents: 9000, // no end-cap tables this show; kept for the type
  bundle: {
    enabled: false, // no 6' end-cap bundles this show — all tables are uniform 8'
    type: "fixed" as "fixed" | "percent",
    value: 1000,
  },
  holdMinutes: 10, // client-side checkout countdown (UX only)
  zelleHoldHours: 12, // server-side deadline to complete a Zelle payment before the hold is released
  maxTablesPerReservation: 0, // 0 = no limit
  // Payment: online processor not live yet — collect via Zelle, hold the table,
  // organizer confirms once payment lands. EDIT these with the real Zelle details.
  zelle: {
    name: "Dustin Maberry",
    phone: "(940) 704-9931",
  },
};

export interface PromoCode {
  code: string;
  // fixed = $ off order · percent = % off order · table_price = sets each table's price
  type: "fixed" | "percent" | "table_price";
  value: number; // cents (fixed / table_price) or whole percent (percent)
  label: string;
  maxUses?: number; // total redemptions allowed (enforced server-side)
}

// Discount codes now live in the DB (promo_codes table) and are managed from the
// admin panel. This hardcoded list is just a fallback default for computePricing;
// the client and server pass the live DB codes in. EARLYBIRD940 was migrated to
// the DB (migration 0007).
export const PROMO_CODES: PromoCode[] = [];

// All 100 8' x 2.5' tables on the plan are sellable. The hosts take their own
// tables by holding them from /admin rather than reserving ids here, so this
// stays empty — anything listed would be hidden from the public permanently,
// which is not what an organiser hold is for. The four round tables by the
// entrance are seating, not inventory, and are not in the layout at all.
export const FOUNDER_TABLES: number[] = [];
export const TICKET_TABLES: number[] = [];
export const SEATING_TABLES: number[] = [];
export const RESERVED_TABLES: number[] = [];

export const SEED_RESERVED: number[] = [];
export const SEED_BLOCKED: number[] = [];
export const ENDCAP_IDS: number[] = [];

// Main entrance: the bank of double doors across the top of the plan. The two
// single doors on the bottom wall are exits, drawn so vendors can see them.
export const ENTRANCES: { side: "top" | "right" | "bottom" | "left"; a: number; b: number }[] = [
  { side: "top", a: 51.7, b: 66.1 },
];
export const EXITS: { side: "top" | "right" | "bottom" | "left"; at: number }[] = [
  { side: "bottom", at: 14.4 },
  { side: "bottom", at: 81.1 },
];

// ---------------------------------------------------------------------------
// Authoritative table layout — Ray Clymer Exhibit Hall, January 2027 plan.
// 100 uniform 8' x 2.5' tables numbered 1-100, traced from the venue drawing.
// Coordinates are percentages of the 900 x 1120 reference. THIS is the single
// source of truth: the map, the list view and server-side validation all read
// from it.
//
// All 100 are sellable; organiser tables are held from /admin, not reserved
// here. Ranges: Left wall 01-14 · Right wall 15-28 · Center 1 29-46 ·
// Center 2 47-64 · Center 3 65-82 · Center 4 83-100.
//
// Within each island the order is front row left-to-right, then the two end
// caps, then the back row left-to-right. Consecutive numbers are NOT always
// physically adjacent — the end caps break the run. Don't infer neighbours
// from the number.
// ---------------------------------------------------------------------------
export const TABLE_LAYOUT: TableDef[] = [
  { id: 1, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 15.8036, w: 2, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 2, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 20.7143, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 3, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 25.7143, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 4, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 32.3214, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 5, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 37.2321, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 6, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 42.3214, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 7, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 48.9286, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 8, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 53.8393, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 9, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 58.8393, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 10, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 65.5357, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 11, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 70.4464, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 12, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 75.4464, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 13, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 82.0536, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 14, zone: "Left Wall", group: "left-wall", x: 8.6667, y: 87.0536, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 15, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 15.8929, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 16, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 20.8036, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 17, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 25.8929, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 18, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 32.5, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 19, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 37.4107, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 20, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 42.5, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 21, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 49.0179, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 22, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 54.0179, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 23, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 59.0179, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 24, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 65.625, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 25, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 70.625, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 26, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 75.625, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 27, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 82.2321, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 28, zone: "Right Wall", group: "right-wall", x: 90.4444, y: 87.1429, w: 1.8889, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 29, zone: "Center 1", group: "center-1", x: 24, y: 19.4643, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 30, zone: "Center 1", group: "center-1", x: 30.1111, y: 19.4643, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 31, zone: "Center 1", group: "center-1", x: 36.4444, y: 19.4643, w: 5.5556, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 32, zone: "Center 1", group: "center-1", x: 42.5556, y: 19.4643, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 33, zone: "Center 1", group: "center-1", x: 51.5556, y: 19.4643, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 34, zone: "Center 1", group: "center-1", x: 57.7778, y: 19.4643, w: 5.5556, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 35, zone: "Center 1", group: "center-1", x: 64, y: 19.4643, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 36, zone: "Center 1", group: "center-1", x: 70, y: 19.4643, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 37, zone: "Center 1", group: "center-1", x: 19, y: 21.7857, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 38, zone: "Center 1", group: "center-1", x: 78.5556, y: 21.875, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 39, zone: "Center 1", group: "center-1", x: 24, y: 27.9464, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 40, zone: "Center 1", group: "center-1", x: 30.2222, y: 27.9464, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 41, zone: "Center 1", group: "center-1", x: 36.4444, y: 27.8571, w: 5.6667, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 42, zone: "Center 1", group: "center-1", x: 42.5556, y: 27.9464, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 43, zone: "Center 1", group: "center-1", x: 51.5556, y: 27.9464, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 44, zone: "Center 1", group: "center-1", x: 57.6667, y: 27.8571, w: 5.6667, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 45, zone: "Center 1", group: "center-1", x: 64, y: 27.9464, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 46, zone: "Center 1", group: "center-1", x: 70, y: 27.8571, w: 5.6667, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 47, zone: "Center 2", group: "center-2", x: 24.5556, y: 36.5179, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 48, zone: "Center 2", group: "center-2", x: 30.7778, y: 36.4286, w: 5.6667, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 49, zone: "Center 2", group: "center-2", x: 37, y: 36.5179, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 50, zone: "Center 2", group: "center-2", x: 43.1111, y: 36.5179, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 51, zone: "Center 2", group: "center-2", x: 52.1111, y: 36.5179, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 52, zone: "Center 2", group: "center-2", x: 58.2222, y: 36.5179, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 53, zone: "Center 2", group: "center-2", x: 64.5556, y: 36.5179, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 54, zone: "Center 2", group: "center-2", x: 70.6667, y: 36.5179, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 55, zone: "Center 2", group: "center-2", x: 19.7778, y: 38.75, w: 2, h: 4.6429, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 56, zone: "Center 2", group: "center-2", x: 78.5556, y: 39.0179, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 57, zone: "Center 2", group: "center-2", x: 24.5556, y: 44.9107, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 58, zone: "Center 2", group: "center-2", x: 30.7778, y: 44.9107, w: 5.6667, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 59, zone: "Center 2", group: "center-2", x: 37, y: 45, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 60, zone: "Center 2", group: "center-2", x: 43.1111, y: 45, w: 5.7778, h: 1.4286, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 61, zone: "Center 2", group: "center-2", x: 52.1111, y: 45, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 62, zone: "Center 2", group: "center-2", x: 58.2222, y: 44.9107, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 63, zone: "Center 2", group: "center-2", x: 64.5556, y: 45, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 64, zone: "Center 2", group: "center-2", x: 70.6667, y: 45, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 65, zone: "Center 3", group: "center-3", x: 25.2222, y: 56.6071, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 66, zone: "Center 3", group: "center-3", x: 31.2222, y: 56.6071, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 67, zone: "Center 3", group: "center-3", x: 37.5556, y: 56.6071, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 68, zone: "Center 3", group: "center-3", x: 43.6667, y: 56.6071, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 69, zone: "Center 3", group: "center-3", x: 52.6667, y: 56.6071, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 70, zone: "Center 3", group: "center-3", x: 58.8889, y: 56.6071, w: 5.5556, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 71, zone: "Center 3", group: "center-3", x: 65.1111, y: 56.6071, w: 5.6667, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 72, zone: "Center 3", group: "center-3", x: 71.2222, y: 56.6071, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 73, zone: "Center 3", group: "center-3", x: 19.4444, y: 59.2857, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 74, zone: "Center 3", group: "center-3", x: 79.1111, y: 59.1964, w: 2, h: 4.4643, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 75, zone: "Center 3", group: "center-3", x: 25.2222, y: 65.1786, w: 5.6667, h: 1.4286, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 76, zone: "Center 3", group: "center-3", x: 31.2222, y: 65.0893, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 77, zone: "Center 3", group: "center-3", x: 37.5556, y: 65.1786, w: 5.6667, h: 1.4286, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 78, zone: "Center 3", group: "center-3", x: 43.6667, y: 65.0893, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 79, zone: "Center 3", group: "center-3", x: 52.6667, y: 65.0893, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 80, zone: "Center 3", group: "center-3", x: 58.7778, y: 65.1786, w: 5.6667, h: 1.4286, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 81, zone: "Center 3", group: "center-3", x: 65.1111, y: 65.0893, w: 5.5556, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 82, zone: "Center 3", group: "center-3", x: 71.2222, y: 65.0893, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 83, zone: "Center 4", group: "center-4", x: 25, y: 73.8393, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 84, zone: "Center 4", group: "center-4", x: 31.1111, y: 73.8393, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 85, zone: "Center 4", group: "center-4", x: 37.3333, y: 73.8393, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 86, zone: "Center 4", group: "center-4", x: 43.4444, y: 73.8393, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 87, zone: "Center 4", group: "center-4", x: 52.4444, y: 73.8393, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 88, zone: "Center 4", group: "center-4", x: 58.5556, y: 73.8393, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 89, zone: "Center 4", group: "center-4", x: 64.8889, y: 73.8393, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 90, zone: "Center 4", group: "center-4", x: 71.1111, y: 73.8393, w: 5.6667, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 91, zone: "Center 4", group: "center-4", x: 19.8889, y: 76.7857, w: 1.8889, h: 4.5536, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 92, zone: "Center 4", group: "center-4", x: 78.6667, y: 76.5179, w: 2, h: 4.4643, orientation: "vertical", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 93, zone: "Center 4", group: "center-4", x: 24.8889, y: 82.3214, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 94, zone: "Center 4", group: "center-4", x: 31.1111, y: 82.3214, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 95, zone: "Center 4", group: "center-4", x: 37.3333, y: 82.3214, w: 5.6667, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 96, zone: "Center 4", group: "center-4", x: 43.4444, y: 82.3214, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 97, zone: "Center 4", group: "center-4", x: 52.4444, y: 82.3214, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 98, zone: "Center 4", group: "center-4", x: 58.5556, y: 82.3214, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 99, zone: "Center 4", group: "center-4", x: 64.8889, y: 82.3214, w: 5.7778, h: 1.5179, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
  { id: 100, zone: "Center 4", group: "center-4", x: 71, y: 82.3214, w: 5.7778, h: 1.6071, orientation: "horizontal", lengthFt: 8, depthFt: 2.5, tableType: "standard", bundleEligible: false, adjacentTableIds: [], category: "vendor", shape: "rect" },
];

export const TABLE_BY_ID: Record<number, TableDef> = Object.fromEntries(
  TABLE_LAYOUT.map((t) => [t.id, t])
);

export function getTable(id: number): TableDef | undefined {
  return TABLE_BY_ID[id];
}

// Display order for the legend and the grouped list view (entrance first,
// working back toward the rear of the hall).
export const GROUP_ORDER: TableGroup[] = [
  "left-wall",
  "right-wall",
  "center-1",
  "center-2",
  "center-3",
  "center-4",
];

export const GROUP_LABELS: Record<TableGroup, string> = {
  "left-wall": "Left Wall",
  "right-wall": "Right Wall",
  "center-1": "Center 1 — Entrance",
  "center-2": "Center 2",
  "center-3": "Center 3",
  "center-4": "Center 4 — Back",
};

export interface TableGroupSummary {
  group: TableGroup;
  label: string;
  tables: TableDef[];
  first: number;
  last: number;
  rangeLabel: string; // e.g. "57-68"
}

const pad2 = (n: number) => String(n).padStart(2, "0");

// Derived from TABLE_LAYOUT so the legend can never drift from the inventory.
export const TABLE_GROUPS: TableGroupSummary[] = GROUP_ORDER.map((group) => {
  const tables = TABLE_LAYOUT.filter((t) => t.group === group).sort((a, b) => a.id - b.id);
  const first = tables[0]?.id ?? 0;
  const last = tables[tables.length - 1]?.id ?? 0;
  return {
    group,
    label: GROUP_LABELS[group],
    tables,
    first,
    last,
    rangeLabel: first === last ? pad2(first) : `${pad2(first)}-${pad2(last)}`,
  };
}).filter((g) => g.tables.length > 0);

// Accessible name for a table on the map and in the list view.
export function tableAccessibleName(
  t: TableDef,
  state: "available" | "selected" | "held" | "booked" | "unavailable"
): string {
  return `Table ${pad2(t.id)}, ${GROUP_LABELS[t.group]}, ${t.lengthFt} by ${t.depthFt} feet, ${state}`;
}

// --- Early-bird helpers -----------------------------------------------------
// Everything that prices a table goes through here, so the cart, the page copy
// and the server can never disagree about which price is in force.

export function earlyBirdEndsAt(): Date {
  return new Date(EVENT.earlyBirdEndsIso);
}

export function isEarlyBird(now: Date = new Date()): boolean {
  return now.getTime() < earlyBirdEndsAt().getTime();
}

/** The price one 8' table sells for right now. */
export function currentTablePriceCents(now: Date = new Date()): number {
  return isEarlyBird(now) ? EVENT.earlyBirdPriceCents : EVENT.standardPriceCents;
}

/** What a vendor saves per table by booking before the deadline. */
export function earlyBirdSavingCents(): number {
  return Math.max(0, EVENT.standardPriceCents - EVENT.earlyBirdPriceCents);
}

export function basePriceCents(t: TableDef, now: Date = new Date()): number {
  if (t.tableType === "endcap") return EVENT.endcapPriceCents;
  return currentTablePriceCents(now);
}

export function resolvePromo(input?: string | null, codes: PromoCode[] = PROMO_CODES): PromoCode | null {
  if (!input) return null;
  const norm = input.trim().toUpperCase();
  return codes.find((p) => p.code.toUpperCase() === norm) ?? null;
}

export function formatUSD(cents: number): string {
  const dollars = cents / 100;
  return `$${dollars.toLocaleString("en-US", {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export interface CartLine {
  id: number;
  table: TableDef;
  baseCents: number;
  bundledWith: number | null; // partner 8' table id, if this end cap is bundled
}

export interface Pricing {
  lines: CartLine[];
  bundleCount: number;
  bundleDiscountCents: number;
  baseSubtotalCents: number;
  subtotalAfterBundleCents: number;
  promo: PromoCode | null;
  promoInvalid: boolean;
  promoDiscountCents: number;
  totalCents: number;
}

// Pure pricing engine — used by the cart, checkout, and the server.
// Order of operations: full base price → corner bundle (−$10 each) → discount code.
// A `table_price` code (early bird) resets every table's price; the difference
// from the full price is surfaced as the code's savings so the cart stays clear.
export function computePricing(cartIds: number[], promoInput?: string | null, codes: PromoCode[] = PROMO_CODES): Pricing {
  const cartSet = new Set(cartIds);
  const promo = resolvePromo(promoInput, codes);
  const promoInvalid = !!promoInput && promoInput.trim().length > 0 && !promo;

  const lines: CartLine[] = [];
  let bundleDiscountCents = 0;
  let bundleCount = 0;

  for (const id of cartIds) {
    const table = getTable(id);
    if (!table) continue;
    const baseCents = basePriceCents(table); // full price (shown before discounts)
    let bundledWith: number | null = null;

    if (table.tableType === "endcap" && EVENT.bundle.enabled) {
      const partner = table.adjacentTableIds.find((a) => cartSet.has(a));
      if (partner != null) {
        bundledWith = partner;
        bundleCount += 1;
        bundleDiscountCents +=
          EVENT.bundle.type === "percent"
            ? Math.round((baseCents * EVENT.bundle.value) / 100)
            : EVENT.bundle.value;
      }
    }
    lines.push({ id, table, baseCents, bundledWith });
  }

  const baseSubtotalCents = lines.reduce((s, l) => s + l.baseCents, 0);
  const afterBundle = baseSubtotalCents - bundleDiscountCents;

  let promoDiscountCents = 0;
  if (promo) {
    if (promo.type === "table_price") {
      // Sum the per-table savings (full price minus the flat code price).
      promoDiscountCents = lines.reduce((s, l) => s + Math.max(0, l.baseCents - promo.value), 0);
    } else if (promo.type === "percent") {
      promoDiscountCents = Math.round((afterBundle * promo.value) / 100);
    } else {
      promoDiscountCents = Math.min(promo.value, afterBundle);
    }
  }

  const totalCents = Math.max(0, baseSubtotalCents - bundleDiscountCents - promoDiscountCents);

  return {
    lines,
    bundleCount,
    bundleDiscountCents,
    baseSubtotalCents,
    subtotalAfterBundleCents: afterBundle,
    promo,
    promoInvalid,
    promoDiscountCents,
    totalCents,
  };
}
