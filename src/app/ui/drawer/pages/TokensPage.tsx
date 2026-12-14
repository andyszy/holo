"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";

import { type Account, type AgentKey, type Me, mintKey, revokeKey, startDuesCheckout, startTokenCheckout, watchAccount, watchKeys } from "@/net";
import { FONT, MONO, plainError, shortDate, usdFromCents, usdFromMicros, whenPosted } from "../../kit";
import { Button, C, Empty, ErrorLine, PageHead, Panel, Section, TextButton, body, pillLink, small, table, td, th } from "../parts";
import { useNow } from "../useNow";
import Invites from "./Invites";
import Phone from "./Phone";

/** As the account page words them. */
const ENTRY_LABEL = {
  purchase: "Bought building tokens",
  grant: "A gift of building credit",
  draw: "A build",
  reversal: "Taken back after a refund or dispute",
} as const;

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

function Money({ account }: { account: NonNullable<Account> }) {
  const now = useNow(60_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pay(label: string, start: () => Promise<void>) {
    setError(null);
    setBusy(label);
    try {
      await start();
    } catch (e) {
      setError(plainError(e));
      setBusy(null);
    }
  }

  const { dues } = account;
  const duesPaid = dues.paidThrough !== null && dues.paidThrough > now && dues.lapsedAt === null;
  const surchargePct = Math.round(account.tokenSurcharge * 100);

  return (
    <>
      {!account.open ? (
        <Panel role="status" style={{ marginBottom: 16 }}>
          Payments are not open yet.
        </Panel>
      ) : account.mode === "sandbox" ? (
        <Panel style={{ marginBottom: 16 }}>Test mode: these payments use Stripe&apos;s sandbox, and no real money moves.</Panel>
      ) : null}

      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <span style={{ font: `700 32px/1.1 ${FONT}`, fontVariantNumeric: "tabular-nums", color: C.ink }}>{usdFromMicros(account.balanceMicros)}</span>
        <span style={{ ...small }}>for the built-in agent</span>
      </div>
      <p style={{ ...small, marginTop: 10 }}>
        This is how much the AI models that build for you can charge before you need more. It is counted in dollars of what the model provider charges. A pack costs that
        amount plus a {surchargePct}% surcharge, which goes to the world&apos;s treasury and reserve.
      </p>
      {account.open ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
          {account.packsUsd.map((p) => (
            <Button key={p} disabled={busy !== null} onClick={() => void pay(`pack-${p}`, () => startTokenCheckout(p))}>
              {busy === `pack-${p}` ? "Opening Stripe…" : `Add $${p}`}
            </Button>
          ))}
        </div>
      ) : null}
      <p style={{ ...small, marginTop: 12 }}>The built-in agent opens later. Until then, building runs on your own agent and costs nothing here.</p>

      <Section>Dues</Section>
      <p style={{ ...body, fontSize: 14.5, marginBottom: 0 }}>
        Dues are {usdFromCents(dues.usdPerMonth * 100)} a month.{" "}
        {duesPaid ? `Yours are paid through ${day(dues.paidThrough!)}.` : dues.lapsedAt !== null ? `Your dues lapsed on ${day(dues.lapsedAt)}.` : "You haven't paid dues yet."}
      </p>
      {!duesPaid && account.open ? (
        <>
          <div style={{ marginTop: 12 }}>
            <Button disabled={busy !== null} onClick={() => void pay("dues", startDuesCheckout)}>
              {busy === "dues" ? "Opening Stripe…" : "Pay dues"}
            </Button>
          </div>
          <p style={{ ...small, marginTop: 8 }}>Have a friends-and-family code? Enter it on Stripe&apos;s page.</p>
        </>
      ) : null}

      {error ? <ErrorLine>{error}</ErrorLine> : null}

      <Invites />

      <Section>Recent</Section>
      {account.recent.length === 0 ? (
        <Empty>Nothing yet.</Empty>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {account.recent.map((e) => (
            <li key={`${e.at}-${e.kind}-${e.micros}`} style={{ display: "flex", gap: 12, alignItems: "baseline", padding: "8px 0", borderTop: `1px solid ${C.rule}`, fontSize: 14 }}>
              <span style={{ flex: 1 }}>{ENTRY_LABEL[e.kind]}</span>
              <span style={{ color: C.muted, fontSize: 13, whiteSpace: "nowrap" }}>{day(e.at)}</span>
              <span style={{ fontVariantNumeric: "tabular-nums", minWidth: 64, textAlign: "right" }}>
                {e.micros > 0 ? "+" : "−"}
                {usdFromMicros(Math.abs(e.micros))}
              </span>
            </li>
          ))}
        </ul>
      )}

      {account.setAsideCount ? (
        <Panel role="status" style={{ marginTop: 14 }}>
          {account.setAsideCount === 1 ? "One payment arrived" : `${account.setAsideCount} payments arrived`} that could not be recorded. They are set aside: see
          payments:setAsideEvents.
        </Panel>
      ) : null}
    </>
  );
}

function Keys() {
  const now = useNow(60_000);
  const [keys, setKeys] = useState<AgentKey[] | undefined>(undefined);
  const [asking, setAsking] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The new key, held only here and only until "Done".
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  useEffect(() => watchKeys(setKeys), []);

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    try {
      await revokeKey(id);
      setAsking(null);
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  }

  async function mint(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { key } = await mintKey(n);
      setFresh({ name: n, key });
      setCopied(null);
      setName("");
    } catch (err) {
      setError(plainError(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(key: string) {
    try {
      await navigator.clipboard.writeText(key);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <>
      <Section>Agent keys</Section>
      {keys === undefined ? null : keys.length === 0 ? (
        <Empty>You have made no keys yet.</Empty>
      ) : (
        <table style={table}>
          <thead>
            <tr>
              <th style={th}>Name</th>
              <th style={th}>Created</th>
              <th style={th}>Last used</th>
              <th style={{ ...th, paddingRight: 0 }}>
                <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Revoke</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const revoked = k.revokedAt !== null && k.revokedAt !== undefined;
              return (
                <tr key={k.id} style={revoked ? { color: C.muted } : undefined}>
                  <td style={{ ...td, fontWeight: 600, overflowWrap: "anywhere", textDecoration: revoked ? "line-through" : undefined, color: revoked ? C.muted : C.ink }}>{k.name}</td>
                  <td style={{ ...td, whiteSpace: "nowrap", color: C.muted, textDecoration: revoked ? "line-through" : undefined }}>{shortDate(k.createdAt)}</td>
                  <td style={{ ...td, whiteSpace: "nowrap", color: revoked ? C.muted : C.ink, textDecoration: revoked ? "line-through" : undefined }}>
                    {typeof k.lastUsedAt === "number" ? whenPosted(k.lastUsedAt, now) : "never"}
                  </td>
                  <td style={{ ...td, paddingRight: 0, textAlign: "right", whiteSpace: "nowrap" }}>
                    {revoked ? (
                      <span style={{ color: C.muted, fontSize: 13 }}>Revoked</span>
                    ) : asking === k.id ? (
                      <span style={{ display: "inline-flex", gap: 12 }}>
                        <TextButton tone="warn" disabled={busy} onClick={() => void revoke(k.id)}>
                          Revoke it
                        </TextButton>
                        <TextButton tone="muted" disabled={busy} onClick={() => setAsking(null)}>
                          Keep
                        </TextButton>
                      </span>
                    ) : (
                      <TextButton onClick={() => setAsking(k.id)}>Revoke</TextButton>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {fresh ? (
        <Panel role="status" style={{ marginTop: 16, padding: "14px 16px" }}>
          <p style={{ margin: "0 0 8px", fontWeight: 700 }}>Key for {fresh.name}</p>
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: C.paper,
              border: `1px solid ${C.rule}`,
              font: `500 13px/1.5 ${MONO}`,
              overflowWrap: "anywhere",
              userSelect: "all",
              WebkitUserSelect: "all",
            }}
          >
            {fresh.key}
          </div>
          <p style={{ margin: "10px 0 12px", fontSize: 14 }}>This is the only time the key is shown. Give it to your agent now.</p>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Button onClick={() => void copy(fresh.key)}>Copy</Button>
            <Button
              onClick={() => {
                setFresh(null);
                setCopied(null);
              }}
            >
              Done
            </Button>
            {copied ? (
              <span aria-live="polite" style={{ fontSize: 13.5, color: copied === "yes" ? C.ink : C.warn }}>
                {copied === "yes" ? "Copied" : "Select the key and copy it"}
              </span>
            ) : null}
          </div>
        </Panel>
      ) : (
        <form onSubmit={(e) => void mint(e)} style={{ marginTop: 18 }}>
          <label htmlFor="drawer-key-name" style={{ display: "block", margin: "0 0 6px", font: `600 14px/1.4 ${FONT}`, color: C.ink }}>
            Make a key for an agent
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              id="drawer-key-name"
              className="drawer-field"
              placeholder="macbook"
              autoComplete="off"
              spellCheck={false}
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{
                flex: 1,
                minWidth: 0,
                height: 36,
                padding: "0 12px",
                borderRadius: 999,
                border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
                background: C.paper,
                color: C.ink,
                font: `400 15px/1 ${FONT}`,
              }}
            />
            <Button primary type="submit" disabled={busy || !name.trim()}>
              {busy ? "Making…" : "Make key"}
            </Button>
          </div>
        </form>
      )}
      {error ? <ErrorLine>{error}</ErrorLine> : null}

      <p style={{ ...small, marginTop: 22 }}>
        A key lets an agent claim sites and build as you, wherever you may build. It can&apos;t spend your balance or move money. Your agent&apos;s own model use is billed by
        its maker.
      </p>
    </>
  );
}

export default function TokensPage({ me }: { me: Me }) {
  const [account, setAccount] = useState<Account | undefined>(undefined);
  useEffect(() => (me ? watchAccount(setAccount) : undefined), [me]);

  if (!me) {
    return (
      <>
        <PageHead kicker="Holo" title="Tokens and keys" />
        <p style={body}>Tokens and keys belong to citizens. Holo is by invite only.</p>
        <Link href="/claim" className="drawer-btn" style={{ ...pillLink, marginTop: 6 }}>
          Enter invite code
        </Link>
      </>
    );
  }

  return (
    <>
      <PageHead kicker={`${me.name} · citizen since ${shortDate(me.foundedAt)}`} title="Tokens and keys" />
      {account === undefined ? null : account === null ? <Empty>Your account could not be read. Try again in a moment.</Empty> : <Money account={account} />}
      <Phone />
      <Keys />
    </>
  );
}
