"use client";

/**
 * The pill at the top left that opens the drawer. Beside its icon it carries
 * the world's day and time, then three counts: citizens, visitors looking
 * around and agents at work. Each has an icon and a number, even at zero.
 * The accessible name and each count's title use the same words as the
 * Citizens page. Where the full line does not fit, the pill drops the day and
 * keeps the time with the counts, then drops the counts, then stacks the day
 * over the time.
 *
 * The time is read from the world's clock when the label can change, at the
 * next ten-minute mark of the world's day: one timer, nothing per frame.
 */
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import { type Me, type WorldClock, watchMe, watchWorldClock, worldTime as serverWorldTime } from "@/net";
import { useNotifications } from "../drawer/notifications";
import { clockLabel, secondsToNextTen, worldDay } from "@/world/clock";
import { agentsInWords, citizensInWords, visitorsInWords } from "../counts";
import { useCounts } from "../useStatusWorld";
import { unfocus } from "../kit";
import { PersonIcon, SidebarIcon, TwinkleIcon, VisitorIcon } from "./icons";

export interface Parts {
  day: string | null;
  time: string | null;
  /** All three counts, or null until the population is known. */
  counts: { citizens: number; visitors: number; agents: number } | null;
}

/** One way the label can read: the clock's parts, whether the counts follow, and whether the day sits over the time. */
export interface Way {
  clock: string[];
  counts: boolean;
  stacked: boolean;
}

/** The clock's reading now, and again at each ten-minute mark of the world's day. */
function useWorldClockLabel(now: () => number): { day: string | null; time: string | null } {
  const [clock, setClock] = useState<WorldClock | null>(null);
  const [label, setLabel] = useState<{ day: string | null; time: string | null }>({ day: null, time: null });

  useEffect(
    () =>
      watchWorldClock((c) =>
        setClock((old) => (old && c && old.dayLengthSeconds === c.dayLengthSeconds && old.genesisSeconds === c.genesisSeconds ? old : c)),
      ),
    [],
  );

  useEffect(() => {
    if (!clock) return;
    let timer = 0;
    const tick = () => {
      const t = now();
      const d = worldDay(t, clock.genesisSeconds, clock.dayLengthSeconds);
      const next = { day: d.day === null ? null : `Day ${d.day.toLocaleString("en-US")}`, time: clockLabel(d) };
      setLabel((old) => (old.day === next.day && old.time === next.time ? old : next));
      timer = window.setTimeout(tick, secondsToNextTen(t, clock.dayLengthSeconds) * 1000 + 50);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [clock, now]);

  return label;
}

/** Try the fullest label first. When space is tight the counts can stay beside the time. */
export function variants({ day, time, counts }: Parts): Way[] {
  const clock = [day, time].filter((x): x is string => x !== null);
  const out: Way[] = [];
  const full = day !== null && time !== null && counts !== null;
  if (clock.length > 0 || counts) out.push({ clock, counts: !!counts, stacked: false });
  if (full) out.push({ clock: [time], counts: true, stacked: false });
  if (clock.length > 0 && counts) out.push({ clock, counts: false, stacked: false });
  if (clock.length === 2) out.push({ clock, counts: false, stacked: true });
  if (clock.length === 0) out.push({ clock: [], counts: false, stacked: false });
  return out;
}

export function accessibleName(p: Parts): string {
  const counts = p.counts ? [citizensInWords(p.counts.citizens), visitorsInWords(p.counts.visitors), agentsInWords(p.counts.agents)] : [];
  return `${["Open the drawer", p.day, p.time, ...counts].filter(Boolean).join(". ")}.`;
}

/** One count: its icon and number, a quarter of an em apart, with its words as the pointer's title. */
function Count({ title, icon, n, gapBefore = false }: { title: string; icon: ReactNode; n: number; gapBefore?: boolean }) {
  return (
    <span title={title} style={{ display: "inline-flex", alignItems: "center", gap: "0.25em", marginLeft: gapBefore ? "0.6em" : 0 }}>
      {icon}
      {n.toLocaleString("en-US")}
    </span>
  );
}

export default function DrawerPill({
  worldTime,
  room,
  expanded,
  hidden,
  style,
  onClick,
}: {
  /** World time in seconds; the scene's own clock when there is one. */
  worldTime: (() => number) | null;
  /** How wide the pill may be, in CSS pixels. */
  room: number;
  expanded: boolean;
  hidden: boolean;
  style: CSSProperties;
  onClick(): void;
}) {
  const [me, setMe] = useState<Me>(null);
  useEffect(() => watchMe(setMe), []);
  const { unread } = useNotifications(expanded ? null : me, () => {});
  const now = worldTime ?? serverWorldTime;
  const { day, time } = useWorldClockLabel(now);
  const { citizens: population, visitors, agents } = useCounts();
  const parts: Parts = { day, time, counts: population === null ? null : { citizens: population, visitors, agents } };
  const ways = variants(parts);
  // The counts' digits are tabular, so a count that changes within its number of digits does not ask for a new fit.
  const digits = parts.counts ? `${String(parts.counts.citizens).length}:${String(visitors).length}:${String(agents).length}` : "";
  const key = `${ways.map((w) => `${w.clock.join("|")}${w.counts ? "+" : ""}`).join("/")}${digits}@${Math.round(room)}`;

  // Step down to a shorter way of reading until the pill fits, before the browser paints.
  const [fit, setFit] = useState({ key, level: 0 });
  const level = fit.key === key ? Math.min(fit.level, ways.length - 1) : 0;
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = button.current;
    if (!el || level >= ways.length - 1) return;
    if (el.getBoundingClientRect().width > room) setFit({ key, level: level + 1 });
  }, [key, level, room, ways.length]);

  const way = ways[level] ?? { clock: [], counts: false, stacked: false };
  const iconOnly = way.clock.length === 0 && !way.counts;

  return (
    <button
      ref={button}
      type="button"
      className={iconOnly ? "glass glass-round chrome-move" : "glass glass-pill chrome-move"}
      data-glass=""
      aria-label={accessibleName(parts) + (unread ? " Unread notifications." : "")}
      aria-expanded={expanded}
      tabIndex={hidden ? -1 : undefined}
      style={{
        ...style,
        ...(iconOnly ? null : { padding: way.stacked ? "0 12px 0 10px" : "0 16px 0 10px", gap: way.stacked ? 7 : 8, whiteSpace: "nowrap" }),
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? "none" : "auto",
      }}
      onClick={(e) => {
        unfocus(e);
        onClick();
      }}
    >
      <span style={{ position: "relative", display: "flex" }}>
        <SidebarIcon />
        {unread && <span aria-hidden style={{ position: "absolute", right: -3, top: -3, width: 8, height: 8, background: "#ff7043", borderRadius: "50%", border: "1px solid white" }} />}
      </span>
      {iconOnly ? null : way.stacked ? (
        <span aria-hidden style={{ display: "flex", flexDirection: "column", font: "600 11.5px/1.2 var(--holo-font)", fontVariantNumeric: "tabular-nums" }}>
          {way.clock.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </span>
      ) : (
        <span aria-hidden style={{ display: "flex", alignItems: "center", fontSize: 14, fontVariantNumeric: "tabular-nums" }}>
          {way.clock.join(" · ")}
          {way.counts && parts.counts ? (
            <>
              {way.clock.length > 0 ? <span style={{ whiteSpace: "pre" }}>{" · "}</span> : null}
              <Count title={citizensInWords(parts.counts.citizens)} icon={<PersonIcon size={15} />} n={parts.counts.citizens} />
              <Count title={visitorsInWords(parts.counts.visitors)} icon={<VisitorIcon size={15} />} n={parts.counts.visitors} gapBefore />
              <Count title={agentsInWords(parts.counts.agents)} icon={<TwinkleIcon size={15} />} n={parts.counts.agents} gapBefore />
            </>
          ) : null}
        </span>
      )}
    </button>
  );
}
