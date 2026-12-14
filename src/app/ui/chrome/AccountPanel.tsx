"use client";

import Link from "next/link";

import { type Me, signOut } from "@/net";
import { FONT, unfocus } from "../kit";
import { cornerPanel, dim, menuLink } from "./style";

function since(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

/** "Population: 1 · by invite only", or just the rule while the count is unknown. */
export function populationLine(population: number | null): string {
  return population === null ? "By invite only" : `Population: ${population} · by invite only`;
}

export default function AccountPanel({
  me,
  population,
  onTokens,
  onWaitlist,
  onClose,
}: {
  me: Me | undefined;
  population: number | null;
  onTokens(): void;
  onWaitlist(): void;
  onClose(): void;
}) {
  return (
    <div role="dialog" aria-label="Account" className="chrome-in" style={cornerPanel}>
      {me ? (
        <>
          <div style={{ font: `700 17px/1.3 ${FONT}` }}>{me.name}</div>
          <div style={{ ...dim, marginBottom: 10 }}>Citizen since {since(me.foundedAt)}</div>
          <button
            type="button"
            style={menuLink}
            onClick={(e) => {
              unfocus(e);
              onTokens();
            }}
          >
            Tokens and keys
          </button>
          <button
            type="button"
            style={menuLink}
            onClick={(e) => {
              unfocus(e);
              void signOut().then(onClose);
            }}
          >
            Sign out of this browser
          </button>
          <div style={{ ...dim, fontSize: 13, marginTop: 6 }}>Signing in again takes a new code.</div>
        </>
      ) : (
        <>
          <div style={{ font: `700 17px/1.3 ${FONT}` }}>You&rsquo;re visiting</div>
          <div style={{ ...dim, margin: "4px 0 10px" }}>Walk, swim and look at anything you like. Nobody sees a visitor.</div>
          <Link href="/claim" style={menuLink}>
            Enter invite code
          </Link>
          <button
            type="button"
            style={menuLink}
            onClick={(e) => {
              unfocus(e);
              onWaitlist();
            }}
          >
            Join the waitlist
          </button>
        </>
      )}
      <div style={{ ...dim, fontSize: 13, marginTop: 10, paddingTop: 10, borderTop: "1px solid rgba(255,255,255,0.16)" }}>{populationLine(population)}</div>
    </div>
  );
}
