"use client";

/**
 * The account page's invites (LAWS/civil/citizenship.md, "Invites"): how many
 * people are left of the law's number, a code made good for some of them and
 * shown once, open codes with how far each shared one is used and when they
 * run out, and everyone who joined on any of them.
 */
import { useEffect, useState } from "react";

import { LAW } from "../../../../../convex/law";
import { type Invites as InvitesData, type Me, cancelInvite, makeInvite, watchInvites, watchMe } from "@/net";
import { INVITE_GIFT_CENTS, invitationMessage } from "../../../invite/invitation";
import { FONT, MONO, plainError, shortDate } from "../../kit";
import { Button, C, ErrorLine, Panel, Section, TextButton, small, table, td, th } from "../parts";
import { useNow } from "../useNow";

export default function Invites() {
  const now = useNow(60_000);
  const [data, setData] = useState<InvitesData | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  // The new code, held only here and only until "Done".
  const [fresh, setFresh] = useState<{ code: string; expiresAt: number; uses: number } | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  // How many people the next code is good for, as typed.
  const [usesText, setUsesText] = useState("1");
  // Whose name the invitation carries, and whether it was copied.
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [copiedInvitation, setCopiedInvitation] = useState<"yes" | "no" | null>(null);

  useEffect(() => watchInvites(setData), []);
  useEffect(() => watchMe(setMe), []);

  if (!data) return null;

  if (!data.paid) {
    return (
      <>
        <Section>Invites</Section>
        <p style={small}>Invites come with paid dues.</p>
      </>
    );
  }

  const open = data.invites.filter((i) => i.usesLeft > 0 && i.cancelledAt === null && i.expiresAt > now);
  const joined = data.invites.flatMap((i) => i.people.map((p, n) => ({ key: `${i.id}-${n}`, ...p }))).sort((a, b) => b.at - a.at);
  const left = data.left;
  // The most people the next code can be good for: the law's most per code, and no more than are left.
  const most = Math.min(LAW.civil.citizenship.inviteCodeMaxUses, left ?? Infinity);
  const uses = Number(usesText);
  const usesOk = Number.isInteger(uses) && uses >= 1 && uses <= most;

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

  // The words to paste into a text: who is inviting, then the link with the code in its fragment.
  const message = fresh && me ? invitationMessage(window.location.origin, me.name, fresh.code, INVITE_GIFT_CENTS) : null;

  async function copyInvitation(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInvitation("yes");
    } catch {
      setCopiedInvitation("no");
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
          <p style={{ margin: "10px 0 12px", fontSize: 14 }}>
            Shown only this once.{fresh.uses > 1 ? ` Good for ${fresh.uses} people.` : ""} Runs out {shortDate(fresh.expiresAt)}.
          </p>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Button onClick={() => void copy(fresh.code)}>Copy</Button>
            <Button
              onClick={() => {
                setFresh(null);
                setCopied(null);
                setCopiedInvitation(null);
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
          {message ? (
            <>
              <p style={{ margin: "16px 0 8px", fontWeight: 700 }}>Invitation</p>
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: C.paper,
                  border: `1px solid ${C.rule}`,
                  font: `400 14.5px/1.5 ${FONT}`,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                  userSelect: "all",
                  WebkitUserSelect: "all",
                }}
              >
                {message}
              </div>
              <p style={{ margin: "8px 0 12px", fontSize: 14 }}>
                Paste it into a text or an email. The link opens Holo with the code already filled in.{fresh.uses > 1 ? ` Send the same message to each of the ${fresh.uses} people.` : ""}
              </p>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <Button primary onClick={() => void copyInvitation(message)}>
                  Copy invitation
                </Button>
                {copiedInvitation ? (
                  <span aria-live="polite" style={{ fontSize: 13.5, color: copiedInvitation === "yes" ? C.ink : C.warn }}>
                    {copiedInvitation === "yes" ? "Copied" : "Select the invitation and copy it"}
                  </span>
                ) : null}
              </div>
            </>
          ) : null}
        </Panel>
      ) : (
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <Button
            primary
            disabled={busy || left === 0 || !usesOk}
            onClick={() =>
              void act(async () => {
                const made = await makeInvite(uses);
                setFresh({ code: made.code, expiresAt: made.expiresAt, uses });
                setCopied(null);
                setCopiedInvitation(null);
                setUsesText("1");
              })
            }
          >
            {busy ? "Making…" : "Make an invite code"}
          </Button>
          <label style={{ display: "inline-flex", gap: 8, alignItems: "center", font: `400 14px/1 ${FONT}`, color: C.ink }}>
            Good for
            <input
              className="drawer-field"
              type="number"
              inputMode="numeric"
              min={1}
              max={Math.max(1, most)}
              step={1}
              value={usesText}
              disabled={busy || left === 0}
              onChange={(e) => setUsesText(e.target.value)}
              onBlur={() => {
                if (!Number.isFinite(uses) || uses < 1) setUsesText("1");
                else if (uses > most) setUsesText(String(Math.max(1, most)));
                else setUsesText(String(Math.floor(uses)));
              }}
              style={{
                width: 64,
                height: 36,
                padding: "0 10px",
                borderRadius: 999,
                border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
                background: C.paper,
                color: C.ink,
                font: `400 15px/1 ${FONT}`,
                textAlign: "center",
              }}
            />
            {uses === 1 ? "person" : "people"}
          </label>
        </div>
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
                <td style={{ ...td, color: C.muted, whiteSpace: "nowrap" }}>
                  Made {shortDate(i.madeAt)}
                  {i.uses > 1 ? (
                    <div style={{ color: C.ink }}>
                      {i.joinedCount} of {i.uses} used
                    </div>
                  ) : null}
                </td>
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
                        {i.joinedCount > 0 ? "Cancel the rest" : "Cancel it"}
                      </TextButton>
                      <TextButton tone="muted" disabled={busy} onClick={() => setAsking(null)}>
                        Keep
                      </TextButton>
                    </span>
                  ) : (
                    <TextButton onClick={() => setAsking(i.id)}>{i.joinedCount > 0 ? "Cancel the rest" : "Cancel"}</TextButton>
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
            {joined.map((p) => (
              <tr key={p.key}>
                <td style={{ ...td, fontWeight: 600 }}>{p.name}</td>
                <td style={{ ...td, color: C.muted, whiteSpace: "nowrap" }}>{shortDate(p.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
