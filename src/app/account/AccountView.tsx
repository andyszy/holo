"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { type Account, startDuesCheckout, startTokenCheckout, watchAccount } from "@/net";

function usd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(2)}`;
}

function cents(c: number): string {
  return `$${(c / 100).toFixed(2)}`;
}

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

const ENTRY_LABEL = {
  purchase: "Bought building tokens",
  grant: "A gift of building credit",
  draw: "A build",
  reversal: "Taken back after a refund or dispute",
} as const;

export default function AccountView() {
  const [view, setView] = useState<{ account: Account; now: number; returned: string | null } | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      watchAccount((account) =>
        setView({ account, now: Date.now(), returned: new URLSearchParams(window.location.search).get("paid") }),
      ),
    [],
  );

  async function pay(label: string, start: () => Promise<void>) {
    setError(null);
    setBusy(label);
    try {
      await start();
    } catch (e) {
      const data = (e as { data?: { message?: string } }).data;
      setError(data?.message ?? "Something went wrong. Try again in a moment.");
      setBusy(null);
    }
  }

  if (view === undefined) return <main style={styles.main} />;
  const { account, now, returned } = view;

  if (account === null) {
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Your account</h1>
        <p>
          Claim your name first, then come back here to pay dues and buy building tokens.{" "}
          <Link href="/claim" style={styles.link}>
            Claim your name
          </Link>
        </p>
      </main>
    );
  }

  const { dues } = account;
  const duesPaid = dues.paidThrough !== null && dues.paidThrough > now && dues.lapsedAt === null;
  const surchargePct = Math.round(account.tokenSurcharge * 100);

  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Your account</h1>
      <p style={styles.muted}>Signed in as {account.name}.</p>

      {!account.open ? (
        <p role="status" style={styles.notice}>
          Payments are not open yet.
        </p>
      ) : account.mode === "sandbox" ? (
        <p style={styles.notice}>Test mode: these payments use Stripe&apos;s sandbox, and no real money moves.</p>
      ) : null}

      {returned ? (
        <p role="status" style={styles.notice}>
          Thank you. Your payment shows up here as soon as Stripe confirms it, usually within a few seconds.
        </p>
      ) : null}

      <section style={styles.section}>
        <h2 style={styles.h2}>Dues</h2>
        <p>
          Dues are {cents(dues.usdPerMonth * 100)} a month.{" "}
          {duesPaid
            ? `Yours are paid through ${day(dues.paidThrough!)}.`
            : dues.lapsedAt !== null
              ? `Your dues lapsed on ${day(dues.lapsedAt)}.`
              : "You haven't paid dues yet."}
        </p>
        {!duesPaid && account.open ? (
          <>
            <button type="button" style={styles.button} disabled={busy !== null} onClick={() => void pay("dues", startDuesCheckout)}>
              {busy === "dues" ? "Opening Stripe…" : "Pay dues"}
            </button>
            <p style={styles.small}>Have a friends-and-family code? Enter it on Stripe&apos;s page.</p>
          </>
        ) : null}
      </section>

      <section style={styles.section}>
        <h2 style={styles.h2}>Building balance</h2>
        <p style={styles.big}>{usd(account.balanceMicros)}</p>
        <p style={styles.muted}>
          This is how much the AI models that build for you can charge before you need more. It is counted in dollars of what the model
          provider charges. A pack costs that amount plus a {surchargePct}% surcharge, which goes to the world&apos;s treasury and
          reserve.
        </p>
        {account.open ? (
          <div style={styles.row}>
            {account.packsUsd.map((p) => (
              <button
                key={p}
                type="button"
                style={styles.button}
                disabled={busy !== null}
                onClick={() => void pay(`pack-${p}`, () => startTokenCheckout(p))}
              >
                {busy === `pack-${p}` ? "Opening Stripe…" : `Buy $${p}`}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {error ? (
        <p role="alert" style={styles.error}>
          {error}
        </p>
      ) : null}

      <section style={styles.section}>
        <h2 style={styles.h2}>Recent</h2>
        {account.recent.length === 0 ? (
          <p style={styles.muted}>Nothing yet.</p>
        ) : (
          <ul style={styles.list}>
            {account.recent.map((e) => (
              <li key={`${e.at}-${e.kind}-${e.micros}`} style={styles.item}>
                <span>
                  {day(e.at)} · {ENTRY_LABEL[e.kind]}
                </span>
                <span>
                  {e.micros > 0 ? "+" : "−"}
                  {usd(Math.abs(e.micros))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {account.setAsideCount ? (
        <p role="status" style={styles.notice}>
          {account.setAsideCount === 1 ? "One payment arrived" : `${account.setAsideCount} payments arrived`} that could not be
          recorded. They are set aside: see payments:setAsideEvents.
        </p>
      ) : null}

      <p style={styles.small}>
        The treasury holds {cents(account.treasuryCents)} and the reserve {cents(account.reserveCents)}.{" "}
        <Link href="/" style={styles.link}>
          Go to the island
        </Link>
      </p>
    </main>
  );
}

const styles = {
  main: {
    maxWidth: 520,
    margin: "12vh auto",
    padding: "0 24px",
    color: "#e8eef2",
    font: "16px/1.5 system-ui, sans-serif",
  },
  h1: { fontSize: 28, fontWeight: 600, margin: "0 0 4px" },
  h2: { fontSize: 18, fontWeight: 600, margin: "0 0 8px" },
  section: { marginTop: 28 },
  big: { fontSize: 32, fontWeight: 600, margin: "0 0 6px" },
  muted: { opacity: 0.75 },
  small: { fontSize: 14, opacity: 0.7, marginTop: 10 },
  notice: { marginTop: 16, padding: "10px 14px", borderRadius: 10, background: "#16232c" },
  row: { display: "flex", gap: 10, flexWrap: "wrap" as const },
  button: {
    padding: "10px 20px",
    fontSize: 16,
    borderRadius: 10,
    border: 0,
    background: "#e8eef2",
    color: "#0b1116",
    cursor: "pointer",
  },
  list: { listStyle: "none", padding: 0, margin: 0 },
  item: { display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #24313a" },
  error: { color: "#ffb4a8", marginTop: 14 },
  link: { color: "#9fd3ff" },
};
