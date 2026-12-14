"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";

import type { NaturalLaw } from "@/law/types";
import { type Me, signOut, watchMe } from "@/net";
import type { HoloSound } from "./engine";

const CONTROLS: [string, string][] = [
  ["Click", "Look around with the mouse"],
  ["W A S D", "Walk"],
  ["Arrow keys", "Walk with up and down, turn with left and right"],
  ["Shift", "Run (hold while walking)"],
  ["Space", "Jump"],
  ["Deep water", "You swim; the same keys steer"],
  ["M", "Sound on or off"],
  ["Esc", "Let go of the mouse, close a menu"],
  ["?", "Show or hide this list"],
];

/** The same list for a touch screen, where there are no keys. */
const TOUCH_CONTROLS: [string, string][] = [
  ["Pad, bottom left", "Walk; push to the rim to run"],
  ["Drag", "Look around"],
  ["Arrow button", "Jump"],
  ["Deep water", "You swim; the pad still steers"],
  ["Speaker", "Sound on or off"],
];

const FONT = "var(--font-hanken), 'Hanken Grotesk', system-ui, -apple-system, sans-serif";
/** Where the sound choice is remembered in this browser. */
const SOUND_KEY = "holo.sound";

// Clear glass for the chrome, after the approved mockups (proposals/ui-v1): a
// bright rim and a soft shadow, with nothing frosted behind it. A stand-in in
// CSS until the glass is drawn by the renderer itself.
const glass: CSSProperties = {
  height: 40,
  border: 0,
  borderRadius: 20,
  background:
    "linear-gradient(165deg, rgba(255,255,255,0.17) 0%, rgba(255,255,255,0.04) 38%, rgba(255,255,255,0.02) 62%, rgba(255,255,255,0.09) 100%), rgba(10,14,20,0.22)",
  boxShadow:
    "inset 0 1px 0 rgba(255,255,255,0.6), inset 0 0 0 1px rgba(255,255,255,0.28), inset 0 -1px 0 rgba(255,255,255,0.2), 0 1px 2px rgba(0,0,0,0.18), 0 8px 24px rgba(0,0,0,0.22)",
  color: "#fff",
  textShadow: "0 0 1px rgba(0,0,0,0.45), 0 1px 2px rgba(0,0,0,0.35)",
  font: `600 15px/1 ${FONT}`,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: 0,
};

const round: CSSProperties = { ...glass, width: 40 };
const pill: CSSProperties = { ...glass, padding: "0 16px 0 12px" };

const bar: CSSProperties = {
  position: "fixed",
  right: "calc(20px + env(safe-area-inset-right, 0px))",
  bottom: "calc(20px + env(safe-area-inset-bottom, 0px))",
  display: "flex",
  gap: 10,
  alignItems: "center",
};

const panel: CSSProperties = {
  position: "fixed",
  right: "calc(20px + env(safe-area-inset-right, 0px))",
  bottom: "calc(72px + env(safe-area-inset-bottom, 0px))",
  padding: "16px 20px",
  borderRadius: 14,
  background: "rgba(10,14,20,0.86)",
  color: "#fff",
  font: `400 14px/1.5 ${FONT}`,
  boxShadow: "0 4px 24px rgba(0,0,0,0.35)",
  maxWidth: "min(300px, calc(100vw - 40px))",
};

const menuLink: CSSProperties = {
  display: "block",
  width: "100%",
  padding: "7px 0",
  border: 0,
  background: "none",
  color: "#fff",
  font: `600 14px/1.4 ${FONT}`,
  textAlign: "left",
  textDecoration: "underline",
  textUnderlineOffset: 3,
  cursor: "pointer",
};

const dim: CSSProperties = { color: "rgba(255,255,255,0.72)" };

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

/** A click on chrome must not leave the button focused, or Space would press it again instead of jumping. */
function unfocus(e: MouseEvent<HTMLButtonElement>) {
  e.currentTarget.blur();
}

function since(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

export default function HoloView({ law }: { law: NaturalLaw }) {
  const ref = useRef<HTMLDivElement>(null);
  const sound = useRef<HoloSound | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  /** Which panel is open above the buttons; one at a time. */
  const [open, setOpen] = useState<"help" | "account" | null>(null);
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [muted, setMuted] = useState(false);
  const mutedNow = useRef(false);
  /** Sound is playing: the browser has had its click or key press. */
  const [playing, setPlaying] = useState(false);
  /** A finger is the main pointer: a phone or tablet. */
  const [touch, setTouch] = useState(false);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const abort = new AbortController();
    import("./engine")
      .then(({ startHolo }) => startHolo(container, law, window.location.search, abort.signal))
      .then((handle) => {
        if (!handle) return;
        if (cancelled) {
          handle.stop();
          return;
        }
        const stopListening = handle.sound?.onRunning(setPlaying);
        const wasMuted = window.localStorage.getItem(SOUND_KEY) === "off";
        handle.sound?.setMuted(wasMuted);
        mutedNow.current = wasMuted;
        setMuted(wasMuted);
        sound.current = handle.sound;
        setTouch(window.matchMedia("(pointer: coarse)").matches);
        stop = () => {
          stopListening?.();
          sound.current = null;
          handle.stop();
        };
        // The bench takes screenshots: keep every piece of text off the screen.
        if (!handle.bench) setReady(true);
      })
      .catch((e: unknown) => {
        console.error(e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : e);
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      abort.abort();
      stop?.();
    };
  }, [law]);

  useEffect(() => watchMe(setMe), []);

  const toggleSound = useCallback(() => {
    const now = !mutedNow.current;
    mutedNow.current = now;
    sound.current?.setMuted(now);
    window.localStorage.setItem(SOUND_KEY, now ? "off" : "on");
    setMuted(now);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "?") setOpen((v) => (v === "help" ? null : "help"));
      else if (e.key === "Escape") setOpen(null);
      else if (e.code === "KeyM" && !e.repeat) toggleSound();
    };
    // Taking the mouse to look around puts the menus away.
    const onLock = () => {
      if (document.pointerLockElement) setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerlockchange", onLock);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerlockchange", onLock);
    };
  }, [ready, toggleSound]);

  const silent = muted || !playing;
  const soundLabel = muted ? "Turn sound on" : playing ? "Turn sound off" : "Sound starts with your first click or key press";

  return (
    <>
      <div ref={ref} className="holo-root" />
      {ready && (
        <div style={bar}>
          <button
            type="button"
            style={pill}
            aria-haspopup="dialog"
            aria-expanded={open === "account"}
            onClick={(e) => {
              unfocus(e);
              setOpen((v) => (v === "account" ? null : "account"));
            }}
          >
            <Icon>
              <circle cx="12" cy="8.5" r="3.5" />
              <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
            </Icon>
            {me ? me.name : "Visitor"}
          </button>
          <button type="button" style={round} aria-label={soundLabel} title={soundLabel} aria-pressed={!muted} onClick={(e) => {
              unfocus(e);
              toggleSound();
            }}>
            <Icon>
              <path d="M4 9v6h4l5 4V5L8 9z" />
              {silent ? <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" /> : <path d="M16 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10" />}
            </Icon>
          </button>
          <button
            type="button"
            style={{ ...round, fontSize: 17 }}
            aria-label="Keys"
            aria-expanded={open === "help"}
            onClick={(e) => {
              unfocus(e);
              setOpen((v) => (v === "help" ? null : "help"));
            }}
          >
            ?
          </button>
        </div>
      )}
      {ready && open === "account" && (
        <div role="dialog" aria-label="Account" style={panel}>
          {me ? (
            <>
              <div style={{ font: `700 17px/1.3 ${FONT}` }}>{me.name}</div>
              <div style={{ ...dim, marginBottom: 10 }}>Citizen since {since(me.foundedAt)}</div>
              <Link href="/account" style={menuLink}>
                Dues and building tokens
              </Link>
              <button type="button" style={menuLink} onClick={(e) => {
              unfocus(e);
              void signOut().then(() => setOpen(null));
            }}>
                Sign out of this browser
              </button>
              <div style={{ ...dim, fontSize: 13, marginTop: 6 }}>Signing in again takes a new code.</div>
            </>
          ) : (
            <>
              <div style={{ font: `700 17px/1.3 ${FONT}` }}>You&rsquo;re visiting</div>
              <div style={{ ...dim, margin: "4px 0 10px" }}>
                Walk, swim and look at anything you like. Nobody sees a visitor. Becoming a citizen of Holo is by invite only.
              </div>
              <Link href="/claim" style={menuLink}>
                Enter invite code
              </Link>
            </>
          )}
        </div>
      )}
      {ready && open === "help" && (
        <div role="dialog" aria-label="Keys" style={{ ...panel, maxWidth: "min(440px, calc(100vw - 40px))" }}>
          <table style={{ borderCollapse: "collapse" }}>
            <tbody>
              {(touch ? TOUCH_CONTROLS : CONTROLS).map(([key, what]) => (
                <tr key={key}>
                  <td style={{ padding: "3px 18px 3px 0", fontWeight: 600, whiteSpace: "nowrap", verticalAlign: "top" }}>{key}</td>
                  <td style={{ padding: "3px 0", color: "rgba(255,255,255,0.85)" }}>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="holo-error">The world could not start: {error}</div>}
    </>
  );
}
