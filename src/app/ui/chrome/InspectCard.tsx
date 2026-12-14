"use client";

/**
 * The inspector's card: a small reading panel beside the point that was
 * clicked or tapped, kept inside the window. Dark and solid like the other
 * reading panels over the world, never glass.
 */
import { useLayoutEffect, useRef, useState } from "react";

import { FONT, Icon, unfocus } from "../kit";
import { type CardFacts, placeCard } from "./inspectFacts";
import { EDGE, menuLink, panel, Z_PANEL } from "./style";

export default function InspectCard({ facts, x, y, onClose, onOpenRecord }: { facts: CardFacts; x: number; y: number; onClose(): void; onOpenRecord(event: string): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  // Place it once its size is known, and again when its rows fill in.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPlace(placeCard(x, y, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight));
  }, [x, y, facts]);

  // Once placed (a hidden element cannot take focus), the keyboard comes to the card, so Tab reaches its buttons.
  const placed = place !== null;
  useLayoutEffect(() => {
    if (placed) ref.current?.focus({ preventScroll: true });
  }, [placed]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`About ${facts.title}`}
      tabIndex={-1}
      className="chrome-in inspect-card"
      data-inspect-card=""
      style={{
        ...panel,
        position: "fixed",
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        visibility: place ? "visible" : "hidden",
        width: `min(300px, calc(100vw - ${2 * EDGE}px))`,
        padding: "14px 16px 12px",
        zIndex: Z_PANEL,
        outline: "none",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <h2 style={{ flex: 1, minWidth: 0, margin: 0, font: `700 17px/1.3 ${FONT}`, overflowWrap: "anywhere" }}>{facts.title}</h2>
        <button
          type="button"
          aria-label="Close"
          onClick={(e) => {
            unfocus(e);
            onClose();
          }}
          style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "center", width: 26, height: 26, margin: "-3px -6px 0 0", padding: 0, border: 0, borderRadius: 7, background: "none", color: "#fff", cursor: "pointer" }}
        >
          <Icon size={16}>
            <path d="M6 6l12 12M18 6 6 18" />
          </Icon>
        </button>
      </div>
      {facts.rows.length > 0 ? (
        <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 12, rowGap: 3, margin: "8px 0 0", fontSize: 13.5 }}>
          {facts.rows.map((r) => (
            <div key={r.label} style={{ display: "contents" }}>
              <dt style={{ color: "rgba(255,255,255,0.66)" }}>{r.label}</dt>
              <dd style={{ margin: 0, overflowWrap: "anywhere" }}>{r.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {facts.note ? <p style={{ margin: "8px 0 0", fontSize: 13, color: "rgba(255,255,255,0.72)" }}>{facts.note}</p> : null}
      {facts.record ? (
        <button
          type="button"
          style={{ ...menuLink, width: "auto", marginTop: 6, paddingBottom: 2 }}
          onClick={(e) => {
            unfocus(e);
            onOpenRecord(facts.record!);
          }}
        >
          Open its record
        </button>
      ) : null}
    </div>
  );
}
