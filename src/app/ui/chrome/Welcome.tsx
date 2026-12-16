"use client";

/**
 * The welcome card a visitor sees on arrival, once, in this browser: what they
 * can do here (a sandcastle on the beach, with their own agent) and what needs
 * citizenship. A solid card like the notices, with card buttons and a close
 * button. HoloView places it clear of the middle of the view and the controls.
 */
import Link from "next/link";
import { useSyncExternalStore, type CSSProperties } from "react";

import { FONT, Icon, unfocus } from "../kit";
import { dim, panel } from "./style";
import { WELCOME_BODY, WELCOME_KEY, WELCOME_LEAD, type WelcomeAction, welcomeActions, welcomeLabel } from "./welcomeRules";

const listeners = new Set<() => void>();

function readStored(): string | null {
  try {
    return window.localStorage.getItem(WELCOME_KEY);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** What this browser remembers about the welcome card: null until it is put away. Hidden while rendering on the server. */
export function useWelcomeStored(): string | null {
  return useSyncExternalStore(subscribe, readStored, () => "server");
}

/** Put the welcome card away for good in this browser. */
export function markWelcomed(): void {
  try {
    window.localStorage.setItem(WELCOME_KEY, String(Date.now()));
  } catch {
    /* without storage the card may show again after a reload */
  }
  for (const l of listeners) l();
}

/**
 * The card. With `lead`, `body` and `actions` it says something else in the
 * same place and shape: the card a person sees when they open their agent's
 * link (watchRules.ts).
 */
export default function Welcome({
  phone,
  style,
  onBuild,
  onClose,
  lead = WELCOME_LEAD,
  body = WELCOME_BODY,
  actions,
}: {
  phone: boolean;
  style: CSSProperties;
  onBuild(): void;
  onClose(): void;
  lead?: string;
  body?: string;
  actions?: WelcomeAction[];
}) {
  const buttons = actions ?? welcomeActions(phone);
  return (
    <div role="region" aria-label={lead} data-welcome="" className="chrome-in" style={{ ...panel, padding: "14px 12px 16px 18px", ...style }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <p style={{ flex: 1, minWidth: 0, margin: "1px 0 0", textWrap: "pretty" }}>
          <span style={{ display: "block", font: `600 15.5px/1.35 ${FONT}` }}>{lead}</span>
          <span style={{ display: "block", marginTop: 4, font: `400 14px/1.45 ${FONT}`, ...dim }}>{body}</span>
        </p>
        <button type="button" aria-label="Dismiss" title="Dismiss" onClick={onClose} className="card-x" style={{ margin: "-4px -4px 0 0" }}>
          <Icon size={16}>
            <path d="M6 6l12 12M18 6 6 18" />
          </Icon>
        </button>
      </div>
      {buttons.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          {buttons.map((a) => a === "join" ? (
            <Link key={a} href="/claim" className="card-btn" style={{ textDecoration: "none" }} onClick={markWelcomed}>
              {welcomeLabel(a)}
            </Link>
          ) : (
            <button
              key={a}
              type="button"
              className="card-btn"
              onClick={(e) => {
                unfocus(e);
                markWelcomed();
                onBuild();
              }}
            >
              {welcomeLabel(a)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
