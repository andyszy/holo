"use client";

import Link from "next/link";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import { joinWaitlist, type WaitlistResult } from "@/net";
import { LAW } from "../../../../convex/law";
import { FONT, MONO } from "../kit";
import { populationLine } from "./AccountPanel";
import { panel, Z_DIALOG } from "./style";

const WAITLIST_SAYS: Record<WaitlistResult, string> = {
  ok: "You’re on the list.",
  BAD_EMAIL: "That doesn’t look like an email address.",
  FULL: "The waitlist is full for now.",
  SLOW_DOWN: "Too many people at once. Try again in a minute.",
  NO_SERVER: "That didn’t go through. Try again in a moment.",
};

const quiet = { color: "rgba(255,255,255,0.72)" };

const button = {
  height: 32,
  padding: "0 14px",
  borderRadius: 16,
  border: 0,
  background: "rgba(255,255,255,0.92)",
  color: "#101722",
  font: `600 13.5px/1 ${FONT}`,
  cursor: "pointer",
  whiteSpace: "nowrap",
  flex: "none",
} as const;

const link = {
  padding: 0,
  border: 0,
  background: "none",
  color: "#fff",
  font: `600 13.5px/1.4 ${FONT}`,
  textDecoration: "underline",
  textUnderlineOffset: 3,
  cursor: "pointer",
  whiteSpace: "nowrap",
} as const;

/**
 * "Build something": the one line to paste to your own agent. A visitor also
 * gets the way in (an invite code) and the waitlist.
 */
export default function BuildDialog({
  citizen,
  population,
  waitlist: startOnWaitlist,
  onMakeKey,
  onClose,
}: {
  citizen: boolean;
  population: number | null;
  /** Open with the waitlist form showing (from the account menu). */
  waitlist: boolean;
  onMakeKey(): void;
  onClose(): void;
}) {
  const [host] = useState(() => window.location.host);
  const [copied, setCopied] = useState(false);
  const [waitlist, setWaitlist] = useState(startOnWaitlist && !citizen);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [answer, setAnswer] = useState<WaitlistResult | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const line = useRef<HTMLDivElement>(null);

  const prompt = `Read ${host}/build and make me ${citizen ? "a bench under the monkeypod" : "a sandcastle on the beach"}.`;

  useEffect(() => {
    (startOnWaitlist && !citizen ? emailField.current : copyButton.current)?.focus();
  }, [startOnWaitlist, citizen]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
    } catch {
      // No clipboard here: select the line so it can be copied by hand.
      const el = line.current;
      const selection = window.getSelection();
      if (!el || !selection) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  async function join(e: FormEvent) {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    const result = await joinWaitlist(email.trim());
    setSending(false);
    setAnswer(result);
  }

  // Keep Tab inside the card while it is open.
  function trap(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !card.current) return;
    const stops = Array.from(card.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled])"));
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <div aria-hidden style={{ position: "fixed", inset: 0, zIndex: Z_DIALOG }} onClick={onClose} />
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="chrome-build-title"
        className="chrome-in"
        onKeyDown={trap}
        style={{
          ...panel,
          position: "fixed",
          left: "50%",
          top: "50%",
          transform: "translate(-50%, -50%)",
          zIndex: Z_DIALOG + 1,
          width: "min(460px, calc(100vw - 32px))",
          maxHeight: "calc(100dvh - 32px)",
          overflowY: "auto",
          padding: "22px 24px 20px",
          font: `400 15px/1.5 ${FONT}`,
        }}
      >
        <h2 id="chrome-build-title" style={{ margin: "0 0 6px", font: `700 20px/1.25 ${FONT}` }}>
          Build something
        </h2>
        <p style={{ margin: 0 }}>Point your own agent at Holo and tell it what to make:</p>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, padding: "8px 8px 8px 12px", borderRadius: 10, background: "rgba(255,255,255,0.08)" }}>
          <div ref={line} style={{ flex: 1, font: `500 13.5px/1.45 ${MONO}`, userSelect: "all", overflowWrap: "anywhere" }}>
            {prompt}
          </div>
          <button ref={copyButton} type="button" style={button} onClick={() => void copy()}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        {citizen ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
            <p style={{ margin: 0, flex: 1, fontSize: 14 }}>Your agent needs one of your keys to build as you.</p>
            <button type="button" style={button} onClick={onMakeKey}>
              Make a key
            </button>
          </div>
        ) : (
          <p style={{ margin: "12px 0 0", fontSize: 14 }}>
            Anyone can build in sand, and the sea takes it back after {LAW.civil.sand.lifetimeHours} hours. Citizens build to last.
          </p>
        )}
        <p style={{ ...quiet, margin: "10px 0 0", fontSize: 13.5 }}>The built-in agent, paid with building tokens, opens later.</p>
        {!citizen && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.18)", fontSize: 13.5 }}>
            {waitlist ? (
              answer === "ok" ? (
                <p role="status" style={{ margin: 0 }}>
                  {WAITLIST_SAYS.ok}
                </p>
              ) : (
                <form onSubmit={(e) => void join(e)} noValidate>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      ref={emailField}
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      aria-label="Email address"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.currentTarget.value);
                        setAnswer(null);
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        height: 32,
                        boxSizing: "border-box",
                        padding: "0 12px",
                        borderRadius: 16,
                        border: "1px solid rgba(255,255,255,0.35)",
                        background: "rgba(255,255,255,0.06)",
                        color: "#fff",
                        font: `400 14px/1 ${FONT}`,
                      }}
                    />
                    <button type="submit" style={{ ...button, opacity: sending ? 0.6 : 1 }} disabled={sending || email.trim() === ""}>
                      Join
                    </button>
                  </div>
                  {answer && (
                    <p role="alert" style={{ margin: "8px 0 0" }}>
                      {WAITLIST_SAYS[answer]}
                    </p>
                  )}
                  <p style={{ ...quiet, margin: "8px 0 0", fontSize: 12.5 }}>
                    Holo keeps your address and nothing else about you, uses it only to send an invite, and deletes it when you ask.
                  </p>
                </form>
              )
            ) : (
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px 14px" }}>
                <span style={{ flex: 1, whiteSpace: "nowrap" }}>{populationLine(population)}</span>
                <Link href="/claim" style={link}>
                  Enter invite code
                </Link>
                <button
                  type="button"
                  style={link}
                  onClick={() => {
                    setWaitlist(true);
                    // The form replaces this row; give it the keyboard once it is there.
                    window.requestAnimationFrame(() => emailField.current?.focus());
                  }}
                >
                  Join the waitlist
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
