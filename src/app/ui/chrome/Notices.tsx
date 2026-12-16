"use client";

/**
 * The notices: cards in the top right corner, newest on top, all one width.
 * They are the same dark, solid reading panel as the inspector's card
 * (`panel` in ./style), with its card buttons and its close button, never
 * glass: a notice carries a sentence and sometimes two actions.
 */
import { type CSSProperties, useCallback, useLayoutEffect, useRef, useState } from "react";

import { FONT, Icon, unfocus } from "../kit";
import { actionAriaLabel, actionLabel, NOTICE_FADE_MS, type Notice, noticeLines, noticeMs, secondLabel } from "./noticeRules";
import { dim, panel } from "./style";

/** Every notice card is this wide on a computer; on a phone, the screen less its margins. */
export const NOTICE_WIDTH = 340;
/** The space between two cards in the stack. */
export const NOTICE_GAP = 10;
/** How long the others take to slide when a card arrives or leaves. */
const SLIDE_MS = 180;
/** Room around the column for the cards' soft shadows. */
export const SHADOW_ROOM = 24;
/** Leave time to come back after a hover or a key press. */
const RESUME_MS = 3_000;

function NoticeCard({ notice, onAct, onDone, place }: { notice: Notice; onAct(n: Notice, second?: boolean): void; onDone(id: number): void; place(el: HTMLDivElement | null): void }) {
  const second = secondLabel(notice);
  const { lead, rest } = noticeLines(notice);
  const [animation, setAnimation] = useState("notice-in");
  const ms = noticeMs(notice);
  /** `until` is when the card leaves: its own time, or later after a hold. */
  const timer = useRef({ until: 0, pointer: false, focus: false, stop: null as (() => void) | null });
  const start = useCallback(() => {
    const t = timer.current;
    if (t.pointer || t.focus || t.stop) return;
    const now = performance.now();
    t.until = t.until ? Math.max(t.until, now + RESUME_MS) : now + ms;
    const left = t.until - now;
    const fade = window.setTimeout(() => setAnimation("notice-out"), left - NOTICE_FADE_MS);
    const gone = window.setTimeout(() => onDone(notice.id), left);
    t.stop = () => {
      window.clearTimeout(fade);
      window.clearTimeout(gone);
      t.stop = null;
    };
  }, [ms, notice.id, onDone]);

  useLayoutEffect(() => {
    const t = timer.current;
    start();
    return () => t.stop?.();
  }, [start]);

  function hold(by: "pointer" | "focus", inside: boolean) {
    const t = timer.current;
    t[by] = inside;
    if (!inside) return start();
    t.stop?.();
    // A press can start during the fade.
    setAnimation((a) => (a === "notice-out" ? "" : a));
  }

  return (
    <div
      ref={place}
      role="group"
      aria-label={notice.text}
      data-notice={notice.kind}
      className={`notice-card ${animation}`}
      onPointerEnter={() => hold("pointer", true)}
      onPointerLeave={() => hold("pointer", false)}
      onFocus={() => hold("focus", true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) hold("focus", false);
      }}
      style={{ ...panel, pointerEvents: "auto", width: "100%", flex: "none", padding: "14px 12px 14px 16px" }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <p style={{ flex: 1, minWidth: 0, margin: 0, overflowWrap: "anywhere", textWrap: "pretty" }}>
          <span style={{ display: "block", font: `600 14.5px/20px ${FONT}` }}>{lead}</span>
          {rest ? <span style={{ display: "block", marginTop: 2, font: `400 13.5px/1.45 ${FONT}`, ...dim }}>{rest}</span> : null}
        </p>
        <div style={{ display: "flex", flex: "none", alignItems: "center", height: 20, gap: 6, marginRight: -4 }}>
          <button
            type="button"
            className="card-btn notice-action"
            aria-label={actionAriaLabel(notice)}
            onClick={(e) => {
              unfocus(e);
              onAct(notice);
            }}
          >
            {actionLabel(notice)}
          </button>
          <button type="button" aria-label="Dismiss" title="Dismiss" onClick={() => onDone(notice.id)} className="card-x">
            <Icon size={16}>
              <path d="M6 6l12 12M18 6 6 18" />
            </Icon>
          </button>
        </div>
      </div>
      {second ? (
        <button
          type="button"
          className="card-btn"
          style={{ marginTop: 10 }}
          onClick={(e) => {
            unfocus(e);
            onAct(notice, true);
          }}
        >
          {second}
        </button>
      ) : null}
    </div>
  );
}

/**
 * The notices, newest at the top, at most `limit` of them (the hook keeps four;
 * a short screen shows fewer). `style` places the column in the top right;
 * `maxHeight` keeps it clear of the chrome below, cutting off the oldest if
 * the guess of how many fit was wrong. When a card arrives or leaves, the
 * others slide to their new places, unless the reader asked for less motion.
 */
export default function Notices({
  notices,
  limit,
  style,
  onAct,
  onDone,
}: {
  notices: readonly Notice[];
  limit: number;
  style: CSSProperties;
  onAct(n: Notice, second?: boolean): void;
  onDone(id: number): void;
}) {
  const shown = notices.slice(-limit).reverse();
  const cards = useRef(new Map<number, HTMLDivElement>());
  const tops = useRef(new Map<number, number>());
  const order = shown.map((n) => n.id).join(",");

  // Slide the cards that moved from where they were to where they are now.
  useLayoutEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const before = tops.current;
    const after = new Map<number, number>();
    for (const [id, el] of cards.current) {
      const top = el.offsetTop;
      after.set(id, top);
      const was = before.get(id);
      if (still || was === undefined || was === top) continue;
      el.animate([{ transform: `translateY(${was - top}px)` }, { transform: "none" }], { duration: SLIDE_MS, easing: "ease-out" });
    }
    tops.current = after;
  }, [order]);

  return (
    <div
      role="region"
      aria-label="Notices"
      aria-live="polite"
      // The padding, taken back by the margin, keeps the cards' shadows from being cut off at the column's edge.
      style={{ ...style, boxSizing: "content-box", padding: SHADOW_ROOM, margin: -SHADOW_ROOM, display: "flex", flexDirection: "column", gap: NOTICE_GAP, overflow: "hidden", pointerEvents: "none" }}
    >
      {shown.map((n) => (
        <NoticeCard
          key={n.id}
          notice={n}
          onAct={onAct}
          onDone={onDone}
          place={(el) => {
            if (el) cards.current.set(n.id, el);
            else cards.current.delete(n.id);
          }}
        />
      ))}
    </div>
  );
}

/** Each half of the fade matches the transition on `.chrome-veil`. */
export const VEIL_MS = 330;

/** The veil dims the world during a move. The chrome stays above it. */
export function Veil({ on }: { on: boolean }) {
  return <div aria-hidden className="chrome-veil" style={{ opacity: on ? 1 : 0 }} />;
}
