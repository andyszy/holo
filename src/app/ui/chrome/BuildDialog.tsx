"use client";

import Link from "next/link";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import { joinWaitlist, type WaitlistResult } from "@/net";
import { holdsMyKey, myAgentKey } from "@/net/myKey";
import { pageVisitorKey } from "@/net/visitorKey";
import { LAW } from "../../../../convex/law";
import { FONT, MONO } from "../kit";
import { INVITE_ONLY } from "./AccountPanel";
import { buildPrompt, maskKey } from "./buildPrompt";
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
 * Where the key stands while the panel is open: the citizen's agent key, or
 * the page's visitor key. A visitor whose key could not be made ("none") gets
 * the line with no key, and their agent asks for its own.
 */
type KeyState = { s: "getting" } | { s: "making" } | { s: "ready"; key: string } | { s: "full" } | { s: "error"; message: string } | { s: "none" };

/**
 * "Build something": the one line to paste to your own agent. A citizen's line
 * carries their agent key, made the first time and kept in this browser. A
 * visitor's line builds in sand and carries a visitor key this page got when
 * the panel opened, so the key is ready before Copy is tapped (Safari and
 * phones allow a clipboard write only inside the tap). While that key lasts
 * the page tells its agent alone where the visitor stands. A visitor also gets
 * the way in (an invite code) and the waitlist.
 */
export default function BuildDialog({
  citizenId,
  waitlist: startOnWaitlist,
  onOpenKeys,
  onClose,
}: {
  /** The signed-in citizen's id, or null for a visitor. */
  citizenId: string | null;
  /** Open with the waitlist form showing (from the account menu). */
  waitlist: boolean;
  /** Open the Profile page, where keys are listed and turned off. */
  onOpenKeys(): void;
  onClose(): void;
}) {
  const citizen = citizenId !== null;
  const [host] = useState(() => window.location.host);
  const [keyState, setKeyState] = useState<KeyState>(() => (citizenId !== null && !holdsMyKey(citizenId) ? { s: "making" } : { s: "getting" }));
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [waitlist, setWaitlist] = useState(startOnWaitlist && !citizen);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [answer, setAnswer] = useState<WaitlistResult | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const line = useRef<HTMLDivElement>(null);

  const key = keyState.s === "ready" ? keyState.key : null;
  // What Copy puts on the clipboard, and what the box shows: the same line with the key masked.
  const prompt = citizen
    ? key === null
      ? null
      : buildPrompt(host, key)
    : key !== null
      ? buildPrompt(host, key, "visitor")
      : keyState.s === "none"
        ? buildPrompt(host, null)
        : null;
  const shown = key === null ? prompt : buildPrompt(host, maskKey(key), citizen ? "citizen" : "visitor");

  useEffect(() => {
    if (citizenId !== null) return;
    // A visitor: this page's visitor key, made now (or reused while it lasts) so Copy has it at the tap.
    let live = true;
    void pageVisitorKey().then((r) => {
      if (live) setKeyState(r.ok ? { s: "ready", key: r.key } : { s: "none" });
    });
    return () => {
      live = false;
    };
  }, [citizenId]);

  useEffect(() => {
    if (citizenId === null) return;
    let live = true;
    void myAgentKey(citizenId).then((r) => {
      if (!live) return;
      setKeyState(r.ok ? { s: "ready", key: r.key } : r.full ? { s: "full" } : { s: "error", message: r.message });
    });
    return () => {
      live = false;
    };
  }, [citizenId, attempt]);

  useEffect(() => {
    (startOnWaitlist && !citizen ? emailField.current : copyButton.current)?.focus();
  }, [startOnWaitlist, citizen]);

  // Copy is disabled until the key is ready; give it the keyboard then, unless something else has it.
  useEffect(() => {
    if (key === null) return;
    const active = document.activeElement;
    if (!active || active === document.body) copyButton.current?.focus();
  }, [key]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  async function copy() {
    if (prompt === null) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
    } catch {
      // No clipboard here: select the line so it can be copied by hand (onCopy puts the whole key in).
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
        <p style={{ margin: 0 }}>Copy this to your own agent, such as Claude Code or Codex:</p>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, padding: "8px 8px 8px 12px", borderRadius: 10, background: "rgba(255,255,255,0.08)" }}>
          <div
            ref={line}
            data-build-prompt=""
            onCopy={(e) => {
              // Copying the masked line by hand still gives the agent the whole key.
              if (prompt === null) return;
              e.preventDefault();
              e.clipboardData.setData("text/plain", prompt);
            }}
            style={{ flex: 1, font: `500 13.5px/1.45 ${MONO}`, userSelect: shown === null ? "none" : "all", overflowWrap: "anywhere", ...(shown === null ? quiet : null) }}
          >
            {shown ?? (keyState.s === "getting" ? (citizen ? "Getting your key…" : "Getting a key…") : keyState.s === "making" ? "Making your key…" : "No key yet.")}
          </div>
          <button ref={copyButton} type="button" style={{ ...button, opacity: prompt === null ? 0.6 : 1 }} disabled={prompt === null} onClick={() => void copy()}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        {citizen ? (
          keyState.s === "full" ? (
            <p role="alert" style={{ margin: "12px 0 0", fontSize: 14 }}>
              You have {LAW.natural.building.maxAgentKeysPerCitizen} keys already, which is the most anyone may hold. Turn one off under{" "}
              <button type="button" style={link} onClick={onOpenKeys}>
                Profile
              </button>{" "}
              to make room for this one.
            </p>
          ) : keyState.s === "error" ? (
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
              <p role="alert" style={{ margin: 0, flex: 1, fontSize: 14 }}>
                {keyState.message}
              </p>
              <button
                type="button"
                style={button}
                onClick={() => {
                  setKeyState(citizenId !== null && holdsMyKey(citizenId) ? { s: "getting" } : { s: "making" });
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </button>
            </div>
          ) : (
            <p style={{ ...quiet, margin: "10px 0 0", fontSize: 13.5 }}>
              The key in this line lets your agent build as you. You can turn it off any time under{" "}
              <button type="button" style={{ ...link, font: `600 13.5px/1.4 ${FONT}`, color: "rgba(255,255,255,0.9)" }} onClick={onOpenKeys}>
                Profile
              </button>
              .
            </p>
          )
        ) : (
          <>
            <p style={{ margin: "12px 0 0", fontSize: 14 }}>
              Anyone can build in sand, and the sea takes it back after {LAW.civil.sand.lifetimeHours} hours. Citizens build to last.
            </p>
            {key !== null && (
              <p style={{ ...quiet, margin: "8px 0 0", fontSize: 13.5 }}>
                The key in this line lets your agent see where you stand while this page is open, so it can build in front of you. No one else sees you.
              </p>
            )}
          </>
        )}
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
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <span style={{ flex: 1, whiteSpace: "nowrap", marginRight: 6 }}>{INVITE_ONLY}</span>
                <Link href="/claim" className="card-btn" style={{ textDecoration: "none" }}>
                  Enter invite code
                </Link>
                <button
                  type="button"
                  className="card-btn"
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
