"use client";

import { useEffect, useState } from "react";
import { changeMessage, type Inbox, type MessageOp, type Thread, watchInbox, watchThread } from "../messages";
import { FONT, plainError } from "../../kit";
import { maxPostCharacters } from "../laws";
import { Button, C, Empty, ErrorLine, PageHead, Panel, Section, small } from "../parts";

const field = {
  font: `400 16px/1.45 ${FONT}`, padding: 10, borderRadius: 12, border: `1px solid ${C.rule}`,
  width: "100%", boxSizing: "border-box", color: C.ink, background: C.paper,
} as const;
const stack = { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, overflowWrap: "anywhere" } as const;
const actions = { display: "flex", gap: 8, flexWrap: "wrap" } as const;
const status = { new: "New", incoming: "Request", sent: "Request sent", accepted: "Conversation", closed: "Declined" };

export default function MessagesPage({ account, name }: { account: string; name: string }) {
  const [inbox, setInbox] = useState<Inbox>();
  const [peer, setPeer] = useState("");
  const [input, setInput] = useState("");
  useEffect(() => watchInbox(account, setInbox), [account]);
  if (inbox === undefined) return <Empty>Loading messages…</Empty>;
  if (!inbox) return <Empty>Private messages are unavailable.</Empty>;
  const target = input.trim().toLowerCase();
  return (
    <div style={stack}>
      <PageHead kicker="Private · citizens only" title="Messages" />
      {peer ? (
        <>
          <div><Button onClick={() => setPeer("")}>All messages</Button></div>
          <Conversation key={peer} account={account} peer={peer} />
        </>
      ) : (
        <>
          <form style={stack} onSubmit={e => { e.preventDefault(); setPeer(target); }}>
            <label htmlFor="message-peer" style={small}>Open or start a conversation by exact citizen name</label>
            <input id="message-peer" className="drawer-field" style={field} value={input} maxLength={24}
              autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={e => setInput(e.target.value)} />
            <Button type="submit" disabled={!target || target === name}>Open conversation</Button>
          </form>
          <Section>Inbox · unread first</Section>
          {inbox.length === 0 ? <Empty>No messages yet.</Empty> : null}
          {inbox.map(row => (
            <Button key={row.peer} onClick={() => setPeer(row.peer)} style={{ justifyContent: "space-between", minHeight: 44, whiteSpace: "normal" }}>
              <span>{row.peer}</span>
              <span style={small}>{row.unread ? "Unread · " : ""}{row.blocked ? "Blocked" : status[row.state]}</span>
            </Button>
          ))}
        </>
      )}
    </div>
  );
}

function Conversation({ account, peer }: { account: string; peer: string }) {
  const [thread, setThread] = useState<Thread>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [reported, setReported] = useState<string | null>(null);
  useEffect(() => watchThread(account, peer, setThread), [account, peer]);
  const unread = thread?.unread ? thread.letters[0]?.id : null;
  useEffect(() => {
    if (unread) void changeMessage(account, peer, { kind: "read", letter: unread }).catch(e => setError(plainError(e)));
  }, [account, peer, unread]);

  async function change(op: MessageOp) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await changeMessage(account, peer, op);
      if (op.kind === "send") setDraft("");
      if (op.kind === "report") setReported(op.letter);
      setReport(null);
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  }

  if (thread === undefined) return <Empty>Loading conversation…</Empty>;
  if (!thread) return <Empty>Conversation unavailable.</Empty>;
  const { state, blocked, letters } = thread;
  const max = maxPostCharacters();
  const length = [...draft].length;
  return (
    <div style={stack}>
      <h2 style={{ margin: 0, font: `700 18px ${FONT}` }}>{peer}</h2>
      <p style={small}>{blocked ? "Blocked" : status[state]}</p>
      <div style={actions}>
        {state === "incoming" && !blocked ? (
          <>
            <Button primary disabled={busy} onClick={() => change({ kind: "accept" })}>Accept</Button>
            <Button disabled={busy} onClick={() => change({ kind: "decline" })}>Decline permanently</Button>
          </>
        ) : null}
        <Button disabled={busy} onClick={() => change({ kind: blocked ? "unblock" : "block" })}>{blocked ? "Unblock" : "Block"}</Button>
      </div>
      {state === "incoming" && !blocked ? <p style={small}>Accept to exchange messages. Declining stops further messages without notifying the sender.</p> : null}
      {error ? <ErrorLine>{error}</ErrorLine> : null}
      {!blocked && (state === "new" || state === "accepted") ? (
        <form style={stack} onSubmit={e => { e.preventDefault(); void change({ kind: "send", text: draft }); }}>
          <Panel role="note">
            {state === "new" ? <p style={{ marginTop: 0 }}>{peer} can read this request before accepting. You can send only one until they accept.</p> : null}
            Only you and {peer} can read these messages in Holo. No agent access, public record or previews.
            Messages are not end-to-end encrypted. Server operators with database access can technically read them.
            <p>Holo keeps messages and conversation details indefinitely, including in backups. Neither of you can delete them.</p>
            A recipient can share one message and both names with Holo server operators for private moderation by confirming a report.
            Reports stay on file indefinitely. Holo does not forward them or act automatically.
          </Panel>
          <textarea className="drawer-field" aria-label={`Private message to ${peer}`} rows={3} style={field}
            autoComplete="off" spellCheck={false} disabled={busy} value={draft} onChange={e => setDraft(e.target.value)} />
          <span style={small}>{length} of {max} characters · 6 sends per minute, including requests</span>
          <Button primary type="submit" disabled={busy || !draft.trim() || length > max}>{state === "new" ? "Send request" : "Send privately"}</Button>
        </form>
      ) : null}
      {letters.length ? <Section>Newest first</Section> : null}
      {letters.map(m => (
        <Panel key={m.id}>
          <strong>{m.mine ? "You" : peer}</strong>
          <p style={{ whiteSpace: "pre-wrap", unicodeBidi: "plaintext" }}>{m.text}</p>
          {m.mine ? null : reported === m.id ? <span role="status">Report stored privately. No one was notified.</span> : report === m.id ? (
            <>
              <p>Holo will store only this message, its ID, both names and the report time indefinitely in a private queue for server operators with moderation access.</p>
              <p>Nothing goes on the public record. Holo won&apos;t forward the report, notify anyone or take automatic action. Review isn&apos;t guaranteed. Block separately to stop messages. Up to 6 new reports per minute.</p>
              <div style={actions}>
                <Button disabled={busy} onClick={() => change({ kind: "report", letter: m.id, confirmed: true })}>Confirm report</Button>
                <Button disabled={busy} onClick={() => setReport(null)}>Cancel</Button>
              </div>
            </>
          ) : <Button disabled={busy} onClick={() => setReport(m.id)}>Report</Button>}
        </Panel>
      ))}
    </div>
  );
}
