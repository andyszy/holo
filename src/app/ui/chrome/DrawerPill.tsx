"use client";

/**
 * The pill at the top left that opens the drawer. Beside its icon it carries
 * the world's day and time and the population ("Day 63 · 3:40 pm ·
 * Population: 1"), whichever of them are known. Where the full line does not
 * fit, it drops the population, then stacks the day over the time; the
 * accessible name always carries everything.
 *
 * The time is read from the world's clock when the label can change, at the
 * next ten-minute mark of the world's day: one timer, nothing per frame.
 */
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";

import { type WorldClock, watchWorldClock, worldTime as serverWorldTime } from "@/net";
import { clockLabel, secondsToNextTen, worldDay } from "@/world/clock";
import { unfocus } from "../kit";
import { SidebarIcon } from "./icons";

interface Parts {
  day: string | null;
  time: string | null;
  population: string | null;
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

/** The ways the label can read, fullest first. */
function variants(p: Parts): { text: string[]; stacked: boolean }[] {
  const clock = [p.day, p.time].filter((x): x is string => x !== null);
  const all = [...clock, ...(p.population ? [p.population] : [])];
  const out: { text: string[]; stacked: boolean }[] = [];
  if (all.length > 0) out.push({ text: all, stacked: false });
  if (clock.length > 0 && p.population) out.push({ text: clock, stacked: false });
  if (clock.length === 2) out.push({ text: clock, stacked: true });
  if (clock.length === 0) out.push({ text: [], stacked: false });
  return out;
}

export function accessibleName(p: Parts): string {
  const clock = [p.day, p.time].filter(Boolean).join(", ");
  return ["Open the drawer", clock, p.population].filter(Boolean).join(". ");
}

export default function DrawerPill({
  population,
  worldTime,
  room,
  expanded,
  hidden,
  style,
  onClick,
}: {
  population: number | null;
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
  const parts: Parts = { day, time, population: population === null ? null : `Population: ${population.toLocaleString("en-US")}` };
  const ways = variants(parts);
  const key = `${ways.map((w) => w.text.join("|")).join("/")}@${Math.round(room)}`;

  // Step down to a shorter way of reading until the pill fits, before the browser paints.
  const [fit, setFit] = useState({ key, level: 0 });
  const level = fit.key === key ? Math.min(fit.level, ways.length - 1) : 0;
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = button.current;
    if (!el || level >= ways.length - 1) return;
    if (el.getBoundingClientRect().width > room) setFit({ key, level: level + 1 });
  }, [key, level, room, ways.length]);

  const way = ways[level] ?? { text: [], stacked: false };
  const iconOnly = way.text.length === 0;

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
          {way.text.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </span>
      ) : (
        <span aria-hidden style={{ fontSize: 14, fontVariantNumeric: "tabular-nums" }}>
          {way.text.join(" · ")}
        </span>
      )}
    </button>
  );
}
