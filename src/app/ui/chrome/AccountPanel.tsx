"use client";

import Link from "next/link";
import type { CSSProperties } from "react";

import { FONT, unfocus } from "../kit";
import { cornerPanel, dim } from "./style";

/** What a visitor reads wherever they are asked to join. */
export const INVITE_ONLY = "Holo is by invite only.";

/**
 * The visitor's panel, opened by the "Visitor" pill: what a visitor may do,
 * and the two ways in as card buttons, the waitlist first. A citizen's pills
 * open the drawer's Profile and Billing pages instead.
 */
export default function AccountPanel({ place, onWaitlist }: { place: CSSProperties; onWaitlist(): void }) {
  return (
    <div role="dialog" aria-label="Account" className="chrome-in" style={{ ...cornerPanel, ...place }}>
      <div style={{ font: `700 17px/1.3 ${FONT}` }}>You&rsquo;re visiting</div>
      <div style={{ ...dim, margin: "4px 0 0", textWrap: "pretty" }}>Walk, swim and look at anything you like. Nobody sees a visitor. {INVITE_ONLY}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        <button
          type="button"
          className="card-btn"
          onClick={(e) => {
            unfocus(e);
            onWaitlist();
          }}
        >
          Join the waitlist
        </button>
        <Link href="/claim" className="card-btn" style={{ textDecoration: "none" }}>
          Enter invite code
        </Link>
      </div>
    </div>
  );
}
