"use client";

/**
 * The citizen's profile: their name and when they became a citizen, the phone
 * number they sign in with, the keys their agents build with, their invites,
 * and signing out of this browser. Money is on the Billing page.
 */
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";

import { type AgentKey, type Me, type MyPhone, mintKey, revokeKey, signOut, watchKeys, watchMyPhone, watchTextsOn } from "@/net";
import { FONT, MONO, plainError, shortDate, whenPosted } from "../../kit";
import { Button, C, Empty, ErrorLine, PageHead, Panel, Section, TextButton, body, pillLink, small, table, td, th } from "../parts";
import { useNow } from "../useNow";
import Invites from "./Invites";
import Phone from "./Phone";

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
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
        A key lets an agent claim sites and build as you, wherever you may build. Each check it asks for is paid from your building balance, usually well under a
        cent, and it can&apos;t move money anywhere else. Your agent&apos;s own model use is billed by its maker.
      </p>
    </>
  );
}

/** What signing in again takes: a text to the citizen's phone if they have one set and this world can text, else a new code. */
export function signInAgainLine(phoneSet: boolean, textsOn: boolean): string {
  return phoneSet && textsOn ? "You can sign in again with a code texted to your phone." : "Signing in again takes a new code.";
}

function SignOut({ onSignedOut }: { onSignedOut(): void }) {
  const [phone, setPhone] = useState<MyPhone | undefined>(undefined);
  const [textsOn, setTextsOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => watchMyPhone(setPhone), []);
  useEffect(() => watchTextsOn(setTextsOn), []);
  return (
    <>
      <Section>This browser</Section>
      <Button
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void signOut().then(onSignedOut, () => setBusy(false));
        }}
      >
        Sign out of this browser
      </Button>
      <p style={{ ...small, marginTop: 8 }}>{signInAgainLine(phone?.set === true, textsOn)}</p>
    </>
  );
}

export default function ProfilePage({ me, onSignedOut }: { me: Me; onSignedOut(): void }) {
  if (!me) {
    return (
      <>
        <PageHead kicker="Holo" title="Profile" />
        <p style={body}>Profiles belong to citizens. Holo is by invite only.</p>
        <Link href="/claim" className="drawer-btn" style={{ ...pillLink, marginTop: 6 }}>
          Enter invite code
        </Link>
      </>
    );
  }
  return (
    <>
      <PageHead kicker="Profile" title={me.name} />
      <p style={{ ...body, color: C.muted, marginTop: -8 }}>Citizen since {day(me.foundedAt)}</p>
      <Phone />
      <Keys />
      <Invites />
      <SignOut onSignedOut={onSignedOut} />
    </>
  );
}
