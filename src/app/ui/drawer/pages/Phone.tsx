"use client";

/**
 * The account page's phone number (LAWS/civil/citizenship.md, "Signing in"):
 * whether one is set and since when, and the number → code steps to add or
 * change it. Shows nothing when this copy of Holo can't text.
 */
import { useEffect, useState } from "react";

import { type MyPhone, setMyPhone, watchMyPhone, watchTextsOn } from "@/net";
import { FONT, shortDate } from "../../kit";
import { phoneMessage, usePhoneCode } from "../../usePhoneCode";
import { Button, C, ErrorLine, Section, TextButton, small } from "../parts";

const field = {
  flex: 1,
  minWidth: 0,
  height: 36,
  padding: "0 12px",
  borderRadius: 999,
  border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
  background: C.paper,
  color: C.ink,
  font: `400 15px/1 ${FONT}`,
} as const;

const fieldLabel = { display: "block", margin: "0 0 6px", font: `600 14px/1.4 ${FONT}`, color: C.ink } as const;

function Steps({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const p = usePhoneCode("change");
  const [saving, setSaving] = useState(false);
  const busy = p.pending || saving;

  if (p.step === "number") {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (p.number.trim() !== "" && !busy) void p.send();
        }}
      >
        <label htmlFor="drawer-phone" style={fieldLabel}>
          Phone number
        </label>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            id="drawer-phone"
            className="drawer-field"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={40}
            value={p.number}
            onChange={(e) => {
              p.setNumber(e.target.value);
              p.setError(null);
            }}
            disabled={busy}
            aria-describedby="drawer-phone-note"
            style={field}
          />
          <Button primary type="submit" disabled={busy || p.number.trim() === ""}>
            {p.pending ? "Sending…" : "Text me a code"}
          </Button>
        </div>
        <p id="drawer-phone-note" style={{ ...small, marginTop: 8 }}>
          Holo keeps only a scrambled copy of your number, enough to recognise it next time, and shows it to no one.
        </p>
        {p.error ? <ErrorLine>{p.error}</ErrorLine> : null}
        <p style={{ ...small, marginTop: 10 }}>
          <TextButton tone="muted" disabled={busy} onClick={onCancel}>
            Cancel
          </TextButton>
        </p>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (p.code.length < 6 || busy) return;
        void (async () => {
          const proof = await p.check();
          if (proof === null) return;
          setSaving(true);
          try {
            const result = await setMyPhone(proof);
            if (result === "ok") onDone();
            else p.setError(phoneMessage(result));
          } finally {
            setSaving(false);
          }
        })();
      }}
    >
      <p style={{ ...small, color: C.ink, margin: "0 0 10px" }}>We&apos;ve texted a six-digit code to {p.number.trim()}.</p>
      <label htmlFor="drawer-phone-code" style={fieldLabel}>
        Code
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          id="drawer-phone-code"
          className="drawer-field"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          value={p.code}
          onChange={(e) => {
            p.setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
            p.setError(null);
          }}
          disabled={busy}
          style={{ ...field, letterSpacing: "0.3em" }}
        />
        <Button primary type="submit" disabled={busy || p.code.length < 6}>
          {busy ? "Checking…" : "Save number"}
        </Button>
      </div>
      {p.error ? <ErrorLine>{p.error}</ErrorLine> : p.note ? <p style={{ ...small, marginTop: 8 }}>{p.note}</p> : null}
      <p style={{ ...small, marginTop: 10, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <TextButton disabled={busy} onClick={() => void p.resend()}>
          Text it again
        </TextButton>
        <TextButton tone="muted" disabled={busy} onClick={p.back}>
          Use a different number
        </TextButton>
      </p>
    </form>
  );
}

export default function Phone() {
  const [texts, setTexts] = useState(false);
  const [mine, setMine] = useState<MyPhone | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => watchTextsOn(setTexts), []);
  useEffect(() => watchMyPhone(setMine), []);

  if (!texts || !mine) return null;

  return (
    <>
      <Section>Phone</Section>
      {open ? (
        <Steps
          onDone={() => {
            setOpen(false);
            setSaved(true);
          }}
          onCancel={() => setOpen(false)}
        />
      ) : mine.set ? (
        <>
          <p style={{ ...small, color: C.ink, marginBottom: 10 }}>
            A phone number is set{mine.since !== null ? ` (since ${shortDate(mine.since)})` : ""}.{saved ? " Saved." : ""}
          </p>
          <Button
            onClick={() => {
              setSaved(false);
              setOpen(true);
            }}
          >
            Change number
          </Button>
        </>
      ) : (
        <>
          <p style={{ ...small, color: C.ink, marginBottom: 10 }}>No phone number yet. Add one so you can sign in again on another device.</p>
          <Button primary onClick={() => setOpen(true)}>
            Add a phone number
          </Button>
        </>
      )}
    </>
  );
}
