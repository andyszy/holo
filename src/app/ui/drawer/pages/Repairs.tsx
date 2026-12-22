"use client";

import { useEffect, useState } from "react";

import { contestRepair, type Me, type RepairNotice, type RepairPage, watchRepairs } from "@/net";
import { plainError } from "../../kit";
import { Button, C, ErrorLine, InlineLink, Panel, Section, body, link, small } from "../parts";
import type { Inbox, repairInbox } from "../repairInbox";

function Response({ notice }: { notice: RepairNotice }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = [...text.trim()].length;
  const disabled = busy || length === 0 || length > 2000;

  async function submit(action: "object" | "appeal") {
    if (disabled) return;
    setBusy(true);
    setError(null);
    try {
      await contestRepair(action, notice.id, text.trim());
      setText("");
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <label style={small}>
        Reasons (1 to 2000 characters). Public and permanent under your name.
        <textarea
          className="drawer-field"
          rows={3}
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          style={{ width: "100%", boxSizing: "border-box", padding: 8, background: C.paper, color: C.ink, font: "inherit" }}
        />
      </label>
      {length > 2000 && <ErrorLine>Shorten your reasons to 2000 characters.</ErrorLine>}
      {notice.canObject && <Button disabled={disabled} onClick={() => void submit("object")}>Object and pause</Button>}
      {notice.canAppeal && <Button disabled={disabled} onClick={() => void submit("appeal")}>Appeal to the steward</Button>}
      {error && <ErrorLine>{error}</ErrorLine>}
    </div>
  );
}

export function RepairCard({ notice, signedIn, maker = false }: { notice: RepairNotice; signedIn: boolean; maker?: boolean }) {
  const date = new Date(notice.eligibleAt);
  return (
    <Panel style={{ marginBottom: 10, overflowWrap: "anywhere" }}>
      <strong aria-live="polite">{notice.name} · {notice.supersededByMaker ? "Closed — superseded by maker revision" : notice.state}</strong>
      <p style={small}>Maker: {notice.to} · Repairer: {notice.by}</p>
      {!notice.supersededByMaker && <>
        <p style={small}>Earliest approval: <time dateTime={date.toISOString()}>{date.toLocaleString()}</time></p>
        {!notice.current && <p style={small}>This version is no longer eligible for repair.</p>}
        {notice.reviewHeld && <p style={small}>Review in progress or awaiting the operator. No decision yet on this stage.</p>}
      </>}
      <p style={{ whiteSpace: "pre-wrap" }}>{notice.text}</p>
      {notice.reasons && <p style={{ whiteSpace: "pre-wrap" }}>Steward: {notice.reasons}</p>}
      <a style={link} href={`/api/v1/repairs?id=${encodeURIComponent(notice.id)}`} target="_blank" rel="noopener noreferrer">
        Full public record and proposed changes (JSON)
      </a>
      {maker && signedIn && notice.current && (
        <details style={{ ...small, marginTop: 10 }}>
          <summary style={{ color: C.accent, cursor: "pointer" }}>Fix it myself</summary>
          You made this work. You can revise it directly now without waiting for the steward or objecting.
          Give your agent the proposal link above and ask it to revise object {notice.object} under the usual building rules.
          You pay for the check from your building balance. Only a revision that actually lands makes this proposal stale.
          Reading this guide is not an objection and stops nothing. Only filing a public, permanent objection pauses a pending repair for a hearing.
        </details>
      )}
      {signedIn && (notice.canObject || notice.canAppeal) && <Response notice={notice} />}
    </Panel>
  );
}

function groupNotices(rows: RepairNotice[], field: "by" | "object") {
  const groups = new Map<string, RepairNotice[]>();
  for (const notice of rows) {
    const group = groups.get(notice[field]);
    if (group) group.push(notice);
    else groups.set(notice[field], [notice]);
  }
  return [...groups];
}

export function RepairTray({ inbox, store, onProfile }: {
  inbox: Inbox | null;
  store: ReturnType<typeof repairInbox> | null;
  onProfile(): void;
}) {
  // `by` is the server's permanent citizen handle. Object titles need not be unique.
  const repairers = groupNotices(inbox?.rows ?? [], "by");
  return (
    <section style={{ ...body, overflowWrap: "anywhere" }}>
      <Section>Repairs</Section>
      {!inbox || !store ? <p style={small}>No repair notices.</p> : (
        <>
          <p style={small}>Opening or marking a notice read does not pause a repair or change a deadline. Where 48 hours apply, they run from filing.
            Silence is not approval. To object, file public, permanent reasons below the proposal before it lands.</p>
          {repairers.map(([by, notices]) => (
            <details key={by} open style={{ marginBlock: 12 }}>
              <summary style={{ cursor: "pointer", fontWeight: 650, marginBottom: 8 }}>
                {notices.length} {notices.length === 1 ? "notice" : "notices"} from {by}
                {notices.some(n => !inbox.read.has(n.last)) && <span style={small}> · Unread</span>}
              </summary>
              {groupNotices(notices, "object").map(([object, cases]) => (
                <details key={object} open style={{ marginBlock: 8 }}>
                  <summary style={{ cursor: "pointer", marginBottom: 6 }}>
                    {cases[0]!.name || object} · {cases.length} {cases.length === 1 ? "case" : "cases"}
                  </summary>
                  {cases.map(n => (
                    <div key={n.id}>
                      <div style={{ ...small, marginBottom: 6 }}>
                        {inbox.read.has(n.last) ? "Read" : (
                          <><strong>Unread</strong> · <InlineLink onClick={() => store.markRead(n)}>Mark read</InlineLink></>
                        )}
                      </div>
                      <RepairCard notice={n} signedIn maker />
                    </div>
                  ))}
                </details>
              ))}
            </details>
          ))}
          {inbox.error ? (
            <ErrorLine>{inbox.error} <InlineLink onClick={store.retry}>Retry</InlineLink></ErrorLine>
          ) : inbox.loading ? <p role="status">Checking for notices…</p> : inbox.more ? (
            <Button onClick={store.more}>Older cases</Button>
          ) : null}
          <p style={small}>See notices by filing date in <InlineLink onClick={onProfile}>Profile</InlineLink>.</p>
        </>
      )}
    </section>
  );
}

function RepairList({ me, mine }: { me: Me; mine: boolean }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState<RepairPage>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => watchRepairs(mine, cursor, (next) => {
    setPage(next);
    setError(null);
  }, (e) => setError(plainError(e))), [mine, cursor]);

  function turn(next: string | null) {
    setPage(undefined);
    setError(null);
    setCursor(next);
  }

  const rows = page?.page ?? (mine && !cursor ? me?.repairNotices : undefined);
  return (
    <>
      <p style={{ ...small, marginBlock: 10 }}>Before a repair lands, any citizen may object while it is pending or approved. One objection pauses it for a written hearing. The maker, repairer or objector may appeal once per case, even after application. The steward hears both.</p>
      {!me && <p style={small}>Sign in to object or appeal.</p>}
      {error ? <ErrorLine>{error}</ErrorLine> : !rows ? <p role="status">Loading notices…</p> : null}
      {rows?.length === 0 && <p style={small}>No repair notices.</p>}
      {rows?.map((notice) => <RepairCard key={notice.id} notice={notice} signedIn={!!me} maker={mine && notice.to === me?.name} />)}
      {cursor && <Button onClick={() => turn(null)}>Latest notices</Button>}
      {page && !page.isDone && <Button onClick={() => turn(page.continueCursor)}>More notices</Button>}
    </>
  );
}

export default function Repairs({ me, mine = false }: { me: Me; mine?: boolean }) {
  const [open, setOpen] = useState(mine);
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} style={body}>
      <summary style={{ color: C.accent, cursor: "pointer" }}>{mine ? "Your repair notices" : "Public repair notices"}</summary>
      {open && <RepairList me={me} mine={mine} />}
    </details>
  );
}
