"use client";

import { type CSSProperties, useEffect, useState } from "react";

import { FONT, Icon } from "../kit";
import { actionLabel, NOTICE_FADE_MS, NOTICE_MS, type Notice, secondLabel } from "./noticeRules";

/** One notice: its words, its button, and Dismiss. It leaves by itself after NOTICE_MS. */
function NoticeCard({ notice, onAct, onDone }: { notice: Notice; onAct(n: Notice, second?: boolean): void; onDone(id: number): void }) {
  const second = secondLabel(notice);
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
      role="group"
      aria-label={notice.text}
      data-notice={notice.kind}
      className={leaving ? "glass chrome-toast-out" : "glass chrome-toast"}
      data-glass=""
      style={{
        pointerEvents: "auto",
        width: "max-content",
        maxWidth: "100%",
        flexWrap: "wrap",
        justifyContent: "flex-end",
        rowGap: 6,
        columnGap: 10,
        padding: "6px 6px 6px 16px",
        font: `600 14px/1.35 ${FONT}`,
      }}
    >
      <span style={{ flex: "1 1 auto", minWidth: 0, padding: "4px 0", overflowWrap: "anywhere" }}>{notice.text}</span>
      <span style={{ display: "flex", gap: 6, flex: "none" }}>
        <button type="button" className="chrome-chip" onClick={() => onAct(notice)}>
          {actionLabel(notice)}
        </button>
        {second ? (
          <button type="button" className="chrome-chip" onClick={() => onAct(notice, true)}>
            {second}
          </button>
        ) : null}
        <button type="button" className="chrome-chip" aria-label="Dismiss" title="Dismiss" style={{ width: 30, padding: 0, display: "grid", placeItems: "center" }} onClick={() => onDone(notice.id)}>
          <Icon size={14}>
            <path d="M6 6l12 12M18 6L6 18" />
          </Icon>
        </button>
      </span>
    </div>
  );
}

/**
 * The notices, newest at the top, at most `limit` of them (the hook keeps four;
 * a short screen shows fewer). `style` places the column; `maxHeight` keeps it
 * clear of the chrome below, cutting off the oldest if the guess of how many fit was wrong.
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
  return (
    <div
      role="region"
      aria-label="Notices"
      aria-live="polite"
      className="chrome-move"
      style={{ ...style, display: "flex", flexDirection: "column", alignItems: "center", gap: 8, overflow: "hidden", pointerEvents: "none" }}
    >
      {shown.map((n) => (
        <NoticeCard key={n.id} notice={n} onAct={onAct} onDone={onDone} />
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
