"use client";

import { useEffect, useState } from "react";
import { Clock, Tag } from "lucide-react";
import { formatUSD } from "../reserve/tables";
import {
  currentShow,
  isEarlyBirdFor,
  tablePriceCentsFor,
  earlyBirdSavingCentsFor,
  type ShowConfig,
} from "../lib/shows";

function remainingParts(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return {
    d: Math.floor(s / 86400),
    h: Math.floor((s % 86400) / 3600),
    m: Math.floor((s % 3600) / 60),
    s: s % 60,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Live countdown to the early-bird deadline. The deadline is real — the server
 * prices every hold from the same config — so this is a true clock, not a
 * manufactured one.
 *
 * `variant="chip"` is the compact pill used beside the other stats on /reserve;
 * `variant="banner"` is the full call-out.
 */
export default function EarlyBirdBanner({
  variant = "banner",
  show = currentShow(),
}: {
  variant?: "banner" | "chip";
  /** Which show's deadline to count down to. */
  show?: ShowConfig;
}) {
  // Rendered only after mount: the countdown depends on the viewer's clock, and
  // server-rendered text would hydrate mismatched.
  const [left, setLeft] = useState<number | null>(null);

  const endsIso = show.earlyBirdEndsIso;

  useEffect(() => {
    if (!endsIso) return;
    const tick = () => setLeft(new Date(endsIso).getTime() - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endsIso]);

  const live = left != null && left > 0;
  // Before mount, fall back to the server's view so the markup is never empty.
  const active = endsIso ? (left == null ? isEarlyBirdFor(show) : live) : false;

  const now = formatUSD(active ? show.earlyBirdPriceCents : show.standardPriceCents);
  const after = formatUSD(show.standardPriceCents);
  const saving = formatUSD(earlyBirdSavingCentsFor(show));

  if (!active) {
    if (variant === "chip") {
      return (
        <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#171022] border border-white/10 text-sm">
          <Tag size={14} className="text-[#E5E7EB]/50" />
          <span className="text-[#E5E7EB]/50">Tables</span>
          <span className="font-bold text-white">{after}</span>
        </div>
      );
    }
    return null;
  }

  const t = remainingParts(left ?? 0);
  const clock =
    left == null ? null : (
      <span className="font-mono font-bold tabular-nums">
        {t.d > 0 && `${t.d}d `}
        {pad(t.h)}:{pad(t.m)}:{pad(t.s)}
      </span>
    );

  if (variant === "chip") {
    return (
      <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#FACC15]/10 border border-[#FACC15]/40 text-sm text-[#FACC15]">
        <Clock size={14} />
        <span>
          <span className="font-bold">{now}</span> early-bird
          {clock ? <> · ends in {clock}</> : null}
        </span>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#FACC15]/40 bg-gradient-to-r from-[#FACC15]/12 to-[#A855F7]/10 px-5 py-4 sm:px-6 sm:py-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="pixel-eyebrow text-[#FACC15] mb-1.5">Early-bird pricing</p>
          <p className="text-white font-black text-2xl sm:text-3xl leading-none">
            {now}
            <span className="text-base font-bold text-[#E5E7EB]/50"> / table</span>
            <span className="ml-3 text-base font-bold text-[#E5E7EB]/40 line-through">{after}</span>
          </p>
          <p className="text-sm text-[#E5E7EB]/70 mt-1.5">
            Save {saving} a table. The price goes up to {after} the moment the clock runs out —
            book now and your rate is locked in at checkout.
          </p>
        </div>
        <div className="shrink-0 text-left sm:text-right">
          <p className="text-xs uppercase tracking-widest text-[#E5E7EB]/50 mb-1">Ends in</p>
          <p className="text-2xl sm:text-3xl text-[#FACC15]">{clock ?? <span>&nbsp;</span>}</p>
        </div>
      </div>
    </div>
  );
}

/** The plain current price, for copy that just needs a number. */
export function useCurrentTablePrice(show: ShowConfig = currentShow()): string {
  return formatUSD(tablePriceCentsFor(show));
}
