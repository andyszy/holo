"use client";

import Link from "next/link";
import type { CSSProperties } from "react";

import { FONT, unfocus } from "../kit";
import { cornerPanel, dim, menuRow } from "./style";

/** What a visitor reads wherever they are asked to join. */
export const INVITE_ONLY = "Holo is by invite only.";

/**
 * The visitor's panel, opened by the "Visitor" pill: the way to the invite
 * code and the waitlist. A citizen's pills open the drawer's Profile and
 * Billing pages instead.
 */
export default function AccountPanel({ place, onWaitlist }: { place: CSSProperties; onWaitlist(): void }) {
  return (
    <div role="dialog" aria-label="Account" className="chrome-in" style={{ ...cornerPanel, ...place }}>
      <div style={{ font: `700 17px/1.3 ${FONT}` }}>You&rsquo;re visiting</div>
      <div style={{ ...dim, margin: "4px 0 10px" }}>Walk, swim and look at anything you like. Nobody sees a visitor.</div>
      <Link href="/claim" className="card-row" style={menuRow}>
        Enter invite code
      </Link>
      <button
        type="button"
        className="card-row"
        style={menuRow}
        onClick={(e) => {
          unfocus(e);
          onWaitlist();
        }}
      >
        Join the waitlist
      </button>
      <div style={{ ...dim, fontSize: 13, marginTop: 10, paddingTop: 10, borderTop: "1px solid rgba(255,255,255,0.16)" }}>{INVITE_ONLY}</div>
    </div>
  );
}
