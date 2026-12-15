"use client";

/**
 * The pill at the top left that opens the drawer. Beside its icon it carries
 * the world's day and time, then two counts, each an icon and a number: the
 * citizens, and the agents at work right now ("Day 63 · 3:40 pm · [person] 4
 * [twinkle] 2"; src/app/ui/counts.ts, icons from ./icons.tsx). No agent at work shows the
 * twinkle with 0, so the pill keeps one shape. The words are in the
 * accessible name ("Open the drawer. Day 63. 3:40 pm. 4 citizens. 2 agents at
 * work.") and each count's title; the Citizens page says them in full. Where
 * the full line does not fit, it drops both counts, then stacks the day over
 * the time.
 *
 * The time is read from the world's clock when the label can change, at the
 * next ten-minute mark of the world's day: one timer, nothing per frame.
 */
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import { type WorldClock, watchWorldClock, worldTime as serverWorldTime } from "@/net";
import { clockLabel, secondsToNextTen, worldDay } from "@/world/clock";
import { agentsInWords, citizensInWords } from "../counts";
import { useCounts } from "../useStatusWorld";
import { unfocus } from "../kit";
import { PersonIcon, SidebarIcon, TwinkleIcon } from "./icons";

export interface Parts {
  day: string | null;
  time: string | null;
  /** Both counts, or null until the population is known. */
  counts: { citizens: number; agents: number } | null;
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

/** The ways the label can read, fullest first: the counts go first (both together), then the day stacks over the time. */
export function variants(p: Parts): Way[] {
  const clock = [p.day, p.time].filter((x): x is string => x !== null);
  const out: Way[] = [];
  if (clock.length > 0 || p.counts) out.push({ clock, counts: !!p.counts, stacked: false });
  if (clock.length > 0 && p.counts) out.push({ clock, counts: false, stacked: false });
  if (clock.length === 2) out.push({ clock, counts: false, stacked: true });
  if (clock.length === 0) out.push({ clock: [], counts: false, stacked: false });
  return out;
}

export function accessibleName(p: Parts): string {
  const counts = p.counts ? [citizensInWords(p.counts.citizens), agentsInWords(p.counts.agents)] : [];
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
  const now = worldTime ?? serverWorldTime;
  const { day, time } = useWorldClockLabel(now);
  const { citizens: population, agents } = useCounts();
  const parts: Parts = { day, time, counts: population === null ? null : { citizens: population, agents } };
  const ways = variants(parts);
  // The counts' digits are tabular, so a count that changes within its number of digits does not ask for a new fit.
  const digits = parts.counts ? `${String(parts.counts.citizens).length}:${String(parts.counts.agents).length}` : "";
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
      aria-label={accessibleName(parts)}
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
      <SidebarIcon />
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
              <Count title={agentsInWords(parts.counts.agents)} icon={<TwinkleIcon size={15} />} n={parts.counts.agents} gapBefore />
            </>
          ) : null}
        </span>
      )}
    </button>
  );
}
