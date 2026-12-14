"use client";

/**
 * Takedowns in the drawer (charter, article 1.3). Everyone sees the public
 * notice in place of what came down. The sovereign also gets a small control
 * on each post and build: it asks for the reason, then a press confirms.
 */
import { type FormEvent, useId, useState } from "react";

import { type Notice, putBack, takeDown } from "@/net";
import { FONT, plainError, whenPosted } from "../kit";
import { Button, C, ErrorLine, TextButton } from "./parts";

/** "Taken down by the sovereign: <reason> · 6:02 am". */
export function NoticeLine({ notice, now }: { notice: Notice; now: number }) {
  return (
    <p style={{ margin: "2px 0 0", font: `italic 400 14.5px/1.55 ${FONT}`, color: C.muted, overflowWrap: "anywhere" }}>
      Taken down by the {notice.by}: {notice.reason}
      {notice.at > 0 ? <span style={{ fontStyle: "normal", fontSize: 12.5 }}> · {whenPosted(notice.at, now)}</span> : null}
    </p>
  );
}

/**
 * "Take down" on a thing that stands, "Put back" on one that is down. `target`
 * names the thing: its event id (a post's or a build's). Place it as a child
 * of a wrapping flex row: closed it sits at the row's end, open it takes a line.
 */
export function TakedownControl({ target, down, what }: { target: string; down: boolean; what: "post" | "build" | "petition" }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const verb = down ? "Put back" : "Take down";

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (busy || !reason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await (down ? putBack(target, reason) : takeDown(target, reason));
      setOpen(false);
      setReason("");
    } catch (err) {
      setError(plainError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <span style={{ marginLeft: "auto", font: `400 12.5px/1.4 ${FONT}` }}>
        <TextButton tone={down ? "accent" : "warn"} onClick={() => setOpen(true)}>
          {verb}
        </TextButton>
      </span>
    );
  }
  return (
    <form onSubmit={(e) => void confirm(e)} style={{ flexBasis: "100%", margin: "6px 0 2px" }}>
      <label htmlFor={id} style={{ display: "block", margin: "0 0 5px", font: `600 13px/1.4 ${FONT}`, color: C.ink }}>
        {down ? `Reason for putting this ${what} back` : `Reason for taking this ${what} down`} (public)
      </label>
      <input
        id={id}
        className="drawer-field"
        autoFocus
        autoComplete="off"
        maxLength={2000}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        style={{
          width: "100%",
          boxSizing: "border-box",
          height: 34,
          padding: "0 12px",
          borderRadius: 999,
          border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
          background: C.paper,
          color: C.ink,
          font: `400 14.5px/1 ${FONT}`,
        }}
      />
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <Button primary type="submit" disabled={busy || !reason.trim()} style={{ minHeight: 32 }}>
          {busy ? (down ? "Putting back…" : "Taking down…") : `Confirm: ${verb.toLowerCase()}`}
        </Button>
        <Button
          style={{ minHeight: 32 }}
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          Cancel
        </Button>
      </div>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </form>
  );
}
