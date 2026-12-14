"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import type { NaturalLaw } from "@/law/types";

const CONTROLS: [string, string][] = [
  ["Click", "Look around with the mouse"],
  ["W A S D", "Walk"],
  ["Shift", "Run (hold while walking)"],
  ["Space", "Jump"],
  ["Deep water", "You swim; W A S D still steers"],
  ["Esc", "Let go of the mouse"],
  ["?", "Show or hide this list"],
];

const FONT = "var(--font-hanken), 'Hanken Grotesk', system-ui, -apple-system, sans-serif";

const button: CSSProperties = {
  position: "fixed",
  right: 14,
  bottom: 14,
  width: 28,
  height: 28,
  borderRadius: 14,
  border: "1px solid rgba(255,255,255,0.25)",
  background: "rgba(0,0,0,0.25)",
  color: "rgba(255,255,255,0.7)",
  font: `500 14px/1 ${FONT}`,
  cursor: "pointer",
  padding: 0,
};

const panel: CSSProperties = {
  position: "fixed",
  right: 14,
  bottom: 52,
  padding: "16px 20px",
  borderRadius: 10,
  background: "rgba(10,14,20,0.82)",
  color: "#fff",
  font: `400 14px/1.5 ${FONT}`,
  boxShadow: "0 4px 24px rgba(0,0,0,0.35)",
};

export default function HoloView({ law }: { law: NaturalLaw }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [help, setHelp] = useState(false);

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
        stop = handle.stop;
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

  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "?") setHelp((v) => !v);
      else if (e.key === "Escape") setHelp(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ready]);

  return (
    <>
      <div ref={ref} className="holo-root" />
      {ready && (
        <button type="button" aria-label="Keyboard shortcuts" style={button} onClick={() => setHelp((v) => !v)}>
          ?
        </button>
      )}
      {ready && help && (
        <div role="dialog" aria-label="Keyboard shortcuts" style={panel}>
          <table style={{ borderCollapse: "collapse" }}>
            <tbody>
              {CONTROLS.map(([key, what]) => (
                <tr key={key}>
                  <td style={{ padding: "3px 18px 3px 0", fontWeight: 600, whiteSpace: "nowrap" }}>{key}</td>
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
