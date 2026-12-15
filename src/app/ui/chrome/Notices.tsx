"use client";

/**
 * The notices: cards in the top right corner, newest on top, all one width.
 * They are the same dark, solid reading panel as the inspector's card
 * (`panel` in ./style), with its link buttons and its close button, never
 * glass: a notice carries a sentence and sometimes two actions.
 */
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";

import { FONT, Icon, unfocus } from "../kit";
import { actionLabel, NOTICE_FADE_MS, NOTICE_MS, type Notice, noticeLines, secondLabel } from "./noticeRules";
import { dim, menuLink, panel } from "./style";

/** Every notice card is this wide on a computer; on a phone, the screen less its margins. */
export const NOTICE_WIDTH = 340;
/** The space between two cards in the stack. */
export const NOTICE_GAP = 10;
/** How long the others take to slide when a card arrives or leaves. */
const SLIDE_MS = 180;
/** Room around the column for the cards' soft shadows. */
const SHADOW_ROOM = 24;

const link: CSSProperties = { ...menuLink, display: "inline-block", width: "auto", padding: "6px 0 2px" };

/** One notice: its words, its buttons, and Dismiss. It leaves by itself after NOTICE_MS. */
function NoticeCard({ notice, onAct, onDone, place }: { notice: Notice; onAct(n: Notice, second?: boolean): void; onDone(id: number): void; place(el: HTMLDivElement | null): void }) {
  const second = secondLabel(notice);
  const { lead, rest } = noticeLines(notice);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const fade = window.setTimeout(() => setLeaving(true), NOTICE_MS - NOTICE_FADE_MS);
    const gone = window.setTimeout(() => onDone(notice.id), NOTICE_MS);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(gone);
    };
  }, [notice.id, onDone]);

  return (
    <div
      ref={place}
      role="group"
      aria-label={notice.text}
      data-notice={notice.kind}
      className={leaving ? "notice-card notice-out" : "notice-card notice-in"}
      style={{ ...panel, pointerEvents: "auto", width: "100%", flex: "none", padding: "12px 12px 10px 16px" }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <p style={{ flex: 1, minWidth: 0, margin: "1px 0 0", overflowWrap: "anywhere", textWrap: "pretty" }}>
          <span style={{ display: "block", font: `600 14.5px/1.4 ${FONT}` }}>{lead}</span>
          {rest ? <span style={{ display: "block", marginTop: 2, font: `400 13.5px/1.45 ${FONT}`, ...dim }}>{rest}</span> : null}
        </p>
        <button
          type="button"
          aria-label="Dismiss"
          title="Dismiss"
          onClick={() => onDone(notice.id)}
          style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "center", width: 26, height: 26, margin: "-2px -2px 0 0", padding: 0, border: 0, borderRadius: 7, background: "none", color: "#fff", cursor: "pointer" }}
        >
          <Icon size={16}>
            <path d="M6 6l12 12M18 6 6 18" />
          </Icon>
        </button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", columnGap: 18, marginTop: 2 }}>
        <button
          type="button"
          style={link}
          onClick={(e) => {
            unfocus(e);
            onAct(notice);
          }}
        >
          {actionLabel(notice)}
        </button>
        {second ? (
          <button
            type="button"
            style={link}
            onClick={(e) => {
              unfocus(e);
              onAct(notice, true);
            }}
          >
            {second}
          </button>
        ) : null}
      </div>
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

/** How long each half of "Go there"'s fade takes; the CSS transition on `.chrome-veil` matches. */
export const VEIL_MS = 330;

/** The dark veil over the world while "Go there" changes the person's place. The chrome stays above it. */
export function Veil({ on }: { on: boolean }) {
  return <div aria-hidden className="chrome-veil" style={{ opacity: on ? 1 : 0 }} />;
}
