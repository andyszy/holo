"use client";

/**
 * The docket (LAWS/civil/petitions.md): every petition, newest first, with its
 * status, and a citizen's form for filing one. A petition's own page shows its
 * whole text and its history, with "Withdraw" for its author while it waits.
 * Everyone reads all of it, visitors included. A petition that was taken down
 * keeps its place, number, author and date, and shows the notice instead of its words.
 */
import { type FormEvent, useEffect, useId, useState } from "react";

import { LAW } from "../../../../../convex/law";
import { dollars } from "../../../../../convex/steward/prices";
import { type DocketPetition, filePetition, type Me, type Petition, type PetitionBills, watchBills, watchDocket, watchPetition, withdrawPetition } from "@/net";
import { FONT, clockTime, plainError, shortDate } from "../../kit";
import { historyWords, statusWords } from "../billWords";
import Citations from "../Citations";
import type { DrawerPage } from "../Drawer";
import { maxPetitionCharacters } from "../laws";
import { Button, C, Empty, ErrorLine, PageHead, Panel, Section, body, JoinButtons, small } from "../parts";
import { NoticeLine, TakedownControl } from "../Takedown";
import { useNow } from "../useNow";
import Bills from "./Bills";
import Repairs from "./Repairs";

/** How many petitions the docket shows at first, and how many more each press of "Show older petitions" adds. */
const PAGE = 50;

function firstLine(text: string): string {
  return text.split("\n").find((l) => l.trim().length > 0) ?? "";
}

function rulingWords(progress: DocketPetition["progress"], now: number) {
  if (progress?.state === "active" && progress.expiresAt > now) {
    return { label: "Under review", detail: "The steward is reading this petition." };
  }
  if (progress?.state === "retry" && progress.nextTryAt > now) {
    return { label: "Retry scheduled", detail: `The steward will try again no earlier than ${clockTime(progress.nextTryAt)}.` };
  }
  if (progress?.state === "paused") return { label: "Ruling paused", detail: "Work on this ruling is paused. The petition remains on the docket." };
  if (progress?.state === "offline") return { label: "Waiting for the steward", detail: "This petition will wait on the docket until the steward is in office." };
  return { label: "Waiting for the steward", detail: "This petition is waiting for the steward to reach it in filing order." };
}

function StatusTag({ p, now, act = null, stalled = false }: { p: DocketPetition; now: number; act?: number | null; stalled?: boolean }) {
  const { status } = p;
  return (
    <span style={{ flex: "none", font: `600 12.5px/1.4 ${FONT}`, color: status === "filed" ? C.accent : C.muted }}>
      {status === "filed" ? rulingWords(p.progress, now).label : statusWords(status, act, stalled)}
    </span>
  );
}

/** What a petition's bills add to its status: the act's number once enacted, and whether a merged bill stalled. */
function billFacts(bills: PetitionBills | null): { act: number | null; stalled: boolean } {
  const list = bills?.bills ?? [];
  return { act: list.find((b) => b.act)?.act?.number ?? null, stalled: list.some((b) => b.state === "merged" && b.stalled !== null) };
}

/** A docket row's status. Only a merged or enacted petition reads its bills, to name its act or say it stalled. */
function RowStatus({ p, now }: { p: DocketPetition; now: number }) {
  const needs = p.status === "merged" || p.status === "enacted";
  const [bills, setBills] = useState<PetitionBills | null>(null);
  useEffect(() => (needs ? watchBills(p.number, setBills) : undefined), [p.number, needs]);
  const facts = billFacts(needs ? bills : null);
  return <StatusTag p={p} now={now} act={facts.act} stalled={facts.stalled} />;
}

function FileForm({ me, draft, onFiled }: { me: NonNullable<Me>; draft?: string; onFiled(number: number): void }) {
  const max = maxPetitionCharacters();
  const id = useId();
  const [text, setText] = useState(draft ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = [...text.trim()].length;
  const over = length > max;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !text.trim() || over) return;
    setBusy(true);
    setError(null);
    try {
      const number = await filePetition(text);
      setText("");
      onFiled(number);
    } catch (err) {
      setError(plainError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <Section first>
        <label htmlFor={id}>Write a petition</label>
      </Section>
      <textarea
        id={id}
        className="drawer-field"
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{
          display: "block",
          width: "100%",
          boxSizing: "border-box",
          resize: "vertical",
          padding: "10px 12px",
          borderRadius: 12,
          border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
          background: C.paper,
          color: C.ink,
          font: `400 15px/1.5 ${FONT}`,
        }}
      />
      <p aria-live="polite" style={{ ...small, marginTop: 6, color: over ? C.warn : C.muted, fontVariantNumeric: "tabular-nums" }}>
        {length} of {max} characters
      </p>
      <p style={{ ...small, marginTop: 4, color: C.ink }}>It will be public and permanent, under your name, {me.name}.</p>
      <p style={{ ...small, marginTop: 4 }}>
        {me.role === "sovereign"
          ? "As sovereign, you and your authorized agents have no daily petition limit."
          : `You and your agents can file up to ${LAW.civil.petitions.petitionsPerCitizenPerDay} petitions in any 24 hours, including petitions later withdrawn or taken down.`}
      </p>
      <div style={{ marginTop: 12 }}>
        <Button primary type="submit" disabled={busy || !text.trim() || over}>
          {busy ? "Filing…" : "File the petition"}
        </Button>
      </div>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </form>
  );
}

function VisitorLine() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <p style={{ ...small, flex: "1 1 200px", color: C.ink }}>Citizens file petitions. As a visitor you can read them.</p>
      <JoinButtons />
    </div>
  );
}

function Row({ p, now, onOpen }: { p: DocketPetition; now: number; onOpen(): void }) {
  return (
    <li style={{ borderTop: `1px solid ${C.rule}` }}>
      <button
        type="button"
        className="drawer-row"
        onClick={onOpen}
        style={{ display: "block", width: "100%", padding: "10px 6px", margin: "0 -6px", border: 0, borderRadius: 8, background: "none", textAlign: "left", cursor: "pointer", boxSizing: "content-box" }}
      >
        <span style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <span style={{ flex: 1, font: `700 14px/1.4 ${FONT}`, color: C.ink }}>Petition {p.number}</span>
          <RowStatus p={p} now={now} />
        </span>
        <span
          style={{
            display: "block",
            margin: "2px 0 0",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            font: p.takenDown ? `italic 400 14.5px/1.5 ${FONT}` : `400 14.5px/1.5 ${FONT}`,
            color: p.takenDown ? C.muted : C.ink,
          }}
        >
          {p.takenDown ? `Taken down by the ${p.takenDown.by}` : firstLine(p.text)}
        </span>
        <span style={{ display: "block", margin: "1px 0 0", font: `500 12.5px/1.4 ${FONT}`, color: C.muted, overflowWrap: "anywhere" }}>
          {p.by}{p.agent ? ` · filed by ${p.agent}` : ""} · {shortDate(p.filedAt)}
        </span>
      </button>
    </li>
  );
}

export default function DocketPage({ me, draft, onNavigate }: { me: Me; draft?: string; onNavigate(page: DrawerPage): void }) {
  const now = useNow(60_000);
  const [count, setCount] = useState(PAGE);
  const [docket, setDocket] = useState<{ petitions: DocketPetition[]; more: boolean } | undefined>(undefined);
  useEffect(() => watchDocket(count, setDocket), [count]);

  return (
    <>
      <PageHead kicker="Docket · public · permanent" title="Petitions" />
      <Repairs key={me?.id ?? "visitor"} me={me} />
      <div style={{ marginBottom: 26 }}>{me ? <FileForm me={me} draft={draft} onFiled={(number) => onNavigate({ kind: "petition", number })} /> : <VisitorLine />}</div>

      <Section first>On the docket</Section>
      {docket === undefined ? null : docket.petitions.length === 0 ? (
        <Empty>No one has filed a petition yet.</Empty>
      ) : (
        <>
          <ol aria-label="Petitions, newest first" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {docket.petitions.map((p) => (
              <Row key={p.number} p={p} now={now} onOpen={() => onNavigate({ kind: "petition", number: p.number })} />
            ))}
          </ol>
          {docket.more ? (
            <div style={{ marginTop: 12 }}>
              <Button onClick={() => setCount((n) => n + PAGE)}>Show older petitions</Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

function Withdraw({ number }: { number: number }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await withdrawPetition(number);
      setAsking(false);
    } catch (err) {
      setError(plainError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 22 }}>
      {asking ? (
        <Panel role="alert">
          <p style={{ margin: "0 0 10px" }}>Withdraw Petition {number}? It stays on the docket, marked withdrawn, and you can&apos;t undo this.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button primary disabled={busy} onClick={() => void confirm()}>
              {busy ? "Withdrawing…" : "Yes, withdraw it"}
            </Button>
            <Button disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </Panel>
      ) : (
        <Button onClick={() => setAsking(true)}>Withdraw</Button>
      )}
      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </div>
  );
}

/** "Accepted: a change to the world", or "Declined". */
function decisionWords(r: NonNullable<Petition["ruling"]>): string {
  if (r.decision === "declined") return "Declined";
  return r.changeKind === "natural_law" ? "Accepted: a change to natural law" : r.changeKind === "civil_law" ? "Accepted: a change to civil law" : "Accepted: a change to the world";
}

/** The steward's ruling, under the petition. */
function RulingView({ ruling, onNavigate }: { ruling: NonNullable<Petition["ruling"]>; onNavigate?(page: DrawerPage): void }) {
  return (
    <section aria-label="The steward's ruling">
      <Section>The steward&apos;s ruling</Section>
      <p style={{ ...body, margin: "0 0 4px", fontWeight: 700 }}>{decisionWords(ruling)}</p>
      <p style={body}>{ruling.summary}</p>
      <Section>Reasons</Section>
      <p style={{ ...body, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{ruling.reasons}</p>
      <Section>Cost and risk</Section>
      <p style={{ ...body, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{ruling.costAndRisk}</p>
      {ruling.charterClauses.length + ruling.lawFiles.length > 0 ? (
        <>
          <Section>Cited</Section>
          <Citations charterClauses={ruling.charterClauses} lawFiles={ruling.lawFiles} onNavigate={onNavigate} />
        </>
      ) : null}
      <p style={{ ...small, marginTop: 14 }}>
        Ruled by {ruling.model} on {shortDate(ruling.at)}. This ruling cost the treasury {dollars(ruling.costMicros)}.
      </p>
    </section>
  );
}

export function PetitionPage({ number, me, onNavigate }: { number: number; me: Me; onNavigate?(page: DrawerPage): void }) {
  const now = useNow(60_000);
  const [petition, setPetition] = useState<Petition | null | undefined>(undefined);
  const [bills, setBills] = useState<PetitionBills | null>(null);
  useEffect(() => watchPetition(number, setPetition), [number]);
  useEffect(() => watchBills(number, setBills), [number]);

  if (petition === undefined) return <PageHead kicker="Petition · public · permanent" title={`Petition ${number}`} />;
  if (petition === null) {
    return (
      <>
        <PageHead kicker="Petition" title={`Petition ${number}`} />
        <Empty>There is no petition with that number.</Empty>
      </>
    );
  }
  const mine = me !== null && me.name === petition.by;
  const { act, stalled } = billFacts(bills);
  return (
    <>
      <PageHead kicker="Petition · public · permanent" title={`Petition ${petition.number}`} />
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 8px", margin: "-6px 0 14px" }}>
        <StatusTag p={petition} now={now} act={act} stalled={stalled} />
        <span style={{ font: `500 13.5px/1.4 ${FONT}`, color: C.muted, overflowWrap: "anywhere" }}>
          · {petition.agent ? `${petition.by} · filed by ${petition.agent}` : `Filed by ${petition.by}`} on {shortDate(petition.filedAt)}
        </span>
        {me?.role === "sovereign" ? <TakedownControl target={petition.id} down={petition.takenDown !== null} what="petition" /> : null}
      </div>
      {petition.takenDown ? (
        <NoticeLine notice={petition.takenDown} now={now} />
      ) : (
        <p style={{ ...body, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{petition.text}</p>
      )}

      {petition.ruling ? (
        <RulingView ruling={petition.ruling} onNavigate={onNavigate} />
      ) : petition.status === "filed" ? (
        <Panel role="status" style={{ marginTop: 6 }}>
          {rulingWords(petition.progress, now).detail}
        </Panel>
      ) : null}

      {me?.role === "sovereign" && petition.handoff ? (
        <Panel role="note" style={{ marginTop: 14 }}>
          <strong>{petition.handoff === "first" ? "No bill recorded yet." : "A bill was refused or closed."}</strong>{" "}
          Check dispatch runs and GitHub before intervening. If a PR is missing from the docket, check webhook delivery.
          {petition.handoff === "follow_up" ? " Read the previous bills below. Revise an open PR rather than duplicating it. Protected changes need the sovereign’s decision." : null}
          {" "}If dispatch has stopped and a new draft is needed, use a <code>bill/</code> branch in this repository
          against the default branch. Start the PR body with this line:
          <div><code>Petition: {petition.number}</code></div>
          The bill still needs tests and the steward&apos;s review.
        </Panel>
      ) : null}
      {bills ? <Bills bills={bills.bills} onNavigate={onNavigate} /> : null}

      <Section>History</Section>
      <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {historyWords(petition.history, act).map((h) => (
          <li key={`${h.status}:${h.at}`} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "7px 0", borderTop: `1px solid ${C.rule}` }}>
            <span style={{ flex: 1, font: `500 14px/1.45 ${FONT}`, color: C.ink }}>{h.words}</span>
            <span style={{ font: `500 12.5px/1.45 ${FONT}`, color: C.muted, fontVariantNumeric: "tabular-nums" }}>
              {shortDate(h.at)}, {clockTime(h.at)}
            </span>
          </li>
        ))}
      </ol>

      {mine && petition.status === "filed" ? <Withdraw number={petition.number} /> : null}
    </>
  );
}
