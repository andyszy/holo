"use client";

/**
 * The account page's invites (LAWS/civil/citizenship.md, "Invites"): how many
 * are left of the law's number, a code made and shown once, open invites with
 * when they run out, and who joined by the used ones.
 */
import { useEffect, useState } from "react";

import { type Invites as InvitesData, cancelInvite, makeInvite, watchInvites } from "@/net";
import { MONO, plainError, shortDate } from "../../kit";
import { Button, C, ErrorLine, Panel, Section, TextButton, small, table, td, th } from "../parts";
import { useNow } from "../useNow";

export default function Invites() {
  const now = useNow(60_000);
  const [data, setData] = useState<InvitesData | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  // The new code, held only here and only until "Done".
  const [fresh, setFresh] = useState<{ code: string; expiresAt: number } | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  useEffect(() => watchInvites(setData), []);

  if (!data) return null;

  if (!data.paid) {
    return (
      <>
        <Section>Invites</Section>
        <p style={small}>Invites come with paid dues.</p>
      </>
    );
  }

  const open = data.invites.filter((i) => i.usedAt === null && i.cancelledAt === null && i.expiresAt > now);
  const joined = data.invites.filter((i) => i.usedAt !== null);
  const left = data.limit === null ? null : Math.max(0, data.limit - open.length - joined.length);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <>
      <Section>Invites</Section>
      {left !== null ? (
        <p style={{ ...small, color: C.ink, marginBottom: 12 }}>
          {left} of {data.limit} left
        </p>
      ) : null}

      {fresh ? (
        <Panel role="status" style={{ padding: "14px 16px" }}>
          <p style={{ margin: "0 0 8px", fontWeight: 700 }}>Invite code</p>
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: C.paper,
              border: `1px solid ${C.rule}`,
              font: `500 15px/1.5 ${MONO}`,
              letterSpacing: "0.04em",
              overflowWrap: "anywhere",
              userSelect: "all",
              WebkitUserSelect: "all",
            }}
          >
            {fresh.code}
          </div>
          <p style={{ margin: "10px 0 12px", fontSize: 14 }}>Shown only this once. Runs out {shortDate(fresh.expiresAt)}.</p>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Button onClick={() => void copy(fresh.code)}>Copy</Button>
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
                {copied === "yes" ? "Copied" : "Select the code and copy it"}
              </span>
            ) : null}
          </div>
        </Panel>
      ) : (
        <Button
          primary
          disabled={busy || left === 0}
          onClick={() =>
            void act(async () => {
              const made = await makeInvite();
              setFresh({ code: made.code, expiresAt: made.expiresAt });
              setCopied(null);
            })
          }
        >
          {busy ? "Making…" : "Make an invite code"}
        </Button>
      )}
      {error ? <ErrorLine>{error}</ErrorLine> : null}

      {open.length > 0 ? (
        <table style={{ ...table, marginTop: 18 }}>
          <thead>
            <tr>
              <th style={th}>Open</th>
              <th style={th}>Runs out</th>
              <th style={{ ...th, paddingRight: 0 }}>
                <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Cancel</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {open.map((i) => (
              <tr key={i.id}>
                <td style={{ ...td, color: C.muted, whiteSpace: "nowrap" }}>Made {shortDate(i.madeAt)}</td>
                <td style={{ ...td, whiteSpace: "nowrap" }}>{shortDate(i.expiresAt)}</td>
                <td style={{ ...td, paddingRight: 0, textAlign: "right", whiteSpace: "nowrap" }}>
                  {asking === i.id ? (
                    <span style={{ display: "inline-flex", gap: 12 }}>
                      <TextButton
                        tone="warn"
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            await cancelInvite(i.id);
                            setAsking(null);
                          })
                        }
                      >
                        Cancel it
                      </TextButton>
                      <TextButton tone="muted" disabled={busy} onClick={() => setAsking(null)}>
                        Keep
                      </TextButton>
                    </span>
                  ) : (
                    <TextButton onClick={() => setAsking(i.id)}>Cancel</TextButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {joined.length > 0 ? (
        <table style={{ ...table, marginTop: 18 }}>
          <thead>
            <tr>
              <th style={th}>Joined</th>
              <th style={th}>On</th>
            </tr>
          </thead>
          <tbody>
            {joined.map((i) => (
              <tr key={i.id}>
                <td style={{ ...td, fontWeight: 600 }}>{i.joined ?? "—"}</td>
                <td style={{ ...td, color: C.muted, whiteSpace: "nowrap" }}>{shortDate(i.usedAt!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
