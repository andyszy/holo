"use client";

import Link from "next/link";
import type { CSSProperties } from "react";

import { SIGN_IN_HREF } from "../../claim/links";
import { FONT } from "../kit";
import { cornerPanel, dim } from "./style";

/**
 * The visitor's panel, opened by the "Visitor" pill. A citizen's pills
 * open the drawer's Profile and Billing pages instead.
 */
export default function AccountPanel({ place }: { place: CSSProperties }) {
  return (
    <div role="dialog" aria-label="Account" className="chrome-in" style={{ ...cornerPanel, ...place }}>
      <div style={{ font: `700 17px/1.3 ${FONT}` }}>You&rsquo;re visiting</div>
      <div style={{ ...dim, margin: "4px 0 0", textWrap: "pretty" }}>Walk, swim and look at anything you like. Nobody sees a visitor, and the number by the walker at the top says only how many are looking around.</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        <Link href="/claim" className="card-btn card-btn-solid" style={{ textDecoration: "none" }}>
          Become a citizen
        </Link>
        <Link href={SIGN_IN_HREF} className="card-btn" style={{ textDecoration: "none" }}>
          Sign in
        </Link>
      </div>
    </div>
  );
}
