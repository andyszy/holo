"use client";

/**
 * A petition's bills on its docket page (LAWS/civil/bills.md): where each
 * stands, the steward's review in plain words with its advice set apart, the
 * law's text before and after, the files the bill changes, and every step with
 * its time. Every string from GitHub or the steward is rendered as text by
 * React, never as HTML or Markdown.
 */
import { type CSSProperties, useState } from "react";

import { dollars } from "../../../../../convex/steward/prices";
import type { Bill, BillReview } from "@/net";
import { FONT, MONO, clockTime, shortDate } from "../../kit";
import {
  billStateWords,
  commitUrl,
  FILES_SHOWN,
  gateWords,
  groundWords,
  type MarkedLine,
  markChanges,
  outcomeWords,
  shortSha,
  stalledWords,
  trailWords,
} from "../billWords";
import type { DrawerPage } from "../Drawer";
import { findLaw } from "../laws";
import { C, InlineLink, Panel, Section, TextButton, body, link, small } from "../parts";

const prose: CSSProperties = { ...body, whiteSpace: "pre-wrap", overflowWrap: "anywhere" };
/** Read by screen readers, not shown: the word a line's mark stands for. */
const unseen: CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

function External({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" style={link}>
      {children}
    </a>
  );
}

/**
 * Words the bill removed (struck through) or added (bold and underlined), so the
 * change reads without colour. `whole` marks a whole line, with its word for screen readers.
 */
function Mark({ removed, text, whole = false, style }: { removed: boolean; text: string; whole?: boolean; style?: CSSProperties }) {
  const tint = whole ? undefined : `color-mix(in srgb, ${removed ? C.warn : C.accent} 30%, transparent)`;
  const label = whole ? <span style={unseen}>{removed ? "Removed: " : "Added: "}</span> : null;
  return removed ? (
    <del style={{ ...style, textDecoration: "line-through", textDecorationThickness: 1, background: tint, borderRadius: 3 }}>
      {label}
      {text}
    </del>
  ) : (
    <ins style={{ ...style, fontWeight: 650, textDecoration: whole ? "none" : "underline", textUnderlineOffset: 3, textDecorationThickness: 1, background: tint, borderRadius: 3 }}>
      {label}
      {text}
    </ins>
  );
}

/** One side of a law's change: each line, with the removed or added ones marked by a sign, a line style and a tint. */
function Side({ label, lines, mark, empty }: { label: string; lines: MarkedLine[]; mark: "removed" | "added"; empty: string }) {
  const removed = mark === "removed";
  return (
    <div style={{ marginTop: 8 }}>
      <p style={{ ...small, margin: "0 0 4px", fontWeight: 700, color: C.ink }}>{label}</p>
      {lines.length === 0 ? (
        <p style={{ ...small, margin: 0 }}>{empty}</p>
      ) : (
        <div style={{ border: `1px solid ${C.rule}`, borderRadius: 10, padding: "6px 0", background: C.paper }}>
          {lines.map((l, i) => {
            const gap = !l.changed && l.text === "…";
            // An edited line whose words on this side all stay (only added to, or only cut) reads as unchanged here.
            const marked = l.changed && (!l.parts || l.parts.some((p) => p.changed));
            const line: CSSProperties = {
              display: "flex",
              gap: 6,
              padding: "1px 10px 1px 6px",
              font: `400 14px/1.5 ${FONT}`,
              color: gap ? C.muted : C.ink,
              background: marked ? `color-mix(in srgb, ${removed ? C.warn : C.accent} 13%, transparent)` : undefined,
            };
            const text: CSSProperties = { flex: 1, minWidth: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", textDecoration: "none" };
            return (
              <div key={i} style={line}>
                <span aria-hidden style={{ flex: "none", width: 12, textAlign: "center", fontWeight: 700, color: removed ? C.warn : C.accent }}>
                  {marked ? (removed ? "−" : "+") : ""}
                </span>
                {l.changed && l.parts ? (
                  <span style={text}>
                    <span style={unseen}>{removed ? "Changed, before: " : "Changed, after: "}</span>
                    {l.parts.map((part, k) => (part.changed ? <Mark key={k} removed={removed} text={part.text} /> : <span key={k}>{part.text}</span>))}
                  </span>
                ) : l.changed ? (
                  <Mark removed={removed} text={l.text || " "} whole style={text} />
                ) : (
                  <span style={text}>{l.text || " "}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function LawChange({ change, onNavigate }: { change: BillReview["lawChanges"][number]; onNavigate?(page: DrawerPage): void }) {
  const file = change.file.replace(/^LAWS\//, "");
  const law = findLaw(file);
  const marked = markChanges(change.before, change.after);
  return (
    <div style={{ marginTop: 14 }}>
      <p style={{ ...body, margin: 0, fontWeight: 700 }}>
        {law && onNavigate ? <InlineLink onClick={() => onNavigate({ kind: "law", file })}>{law.title}</InlineLink> : (law?.title ?? file)}
        <span style={{ marginLeft: 8, fontFamily: MONO, fontSize: 12, fontWeight: 400, color: C.muted }}>{change.file}</span>
      </p>
      <Side label="Before" lines={marked.before} mark="removed" empty="Nothing: the bill adds this file." />
      <Side label="After" lines={marked.after} mark="added" empty="Nothing: the bill removes this file." />
    </div>
  );
}

function Files({ files }: { files: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? files : files.slice(0, FILES_SHOWN);
  return (
    <>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {shown.map((f) => (
          <li key={f} style={{ padding: "2px 0", font: `400 13px/1.5 ${MONO}`, color: C.ink, overflowWrap: "anywhere" }}>
            {f}
          </li>
        ))}
      </ul>
      {files.length > shown.length ? (
        <p style={{ ...small, marginTop: 4 }}>
          <TextButton onClick={() => setAll(true)}>Show all {files.length} files</TextButton>
        </p>
      ) : null}
    </>
  );
}

/** One review: what it decided, the steward's words, its advice apart, and the law before and after. */
function ReviewView({ review, onNavigate }: { review: BillReview; onNavigate?(page: DrawerPage): void }) {
  const { outcome } = review;
  return (
    <div>
      <p style={{ ...body, margin: "0 0 6px", fontWeight: 700 }}>{outcomeWords(outcome)}</p>
      {outcome === "refused" ? (
        <ul style={{ ...body, paddingLeft: 20 }}>
          {review.grounds.map((g) => (
            <li key={g}>{groundWords(g)}</li>
          ))}
        </ul>
      ) : null}
      {outcome === "stopped" && review.gate ? <p style={{ ...body, margin: "0 0 6px" }}>{gateWords(review.gate)}.</p> : null}
      {review.description.trim() ? <p style={prose}>{review.description}</p> : null}

      {review.costAndRisk.trim() ? (
        <>
          <Section>Cost and risk</Section>
          <p style={prose}>{review.costAndRisk}</p>
        </>
      ) : null}

      {review.advice.trim() ? (
        <section aria-label="The steward's advice">
          <Section>The steward&apos;s advice</Section>
          <Panel style={{ borderLeft: `3px solid color-mix(in srgb, ${C.ink} 28%, transparent)`, borderRadius: "4px 12px 12px 4px" }}>
            <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", font: `400 15px/1.55 ${FONT}` }}>{review.advice}</p>
          </Panel>
          <p style={{ ...small, marginTop: 6 }}>Advice is the steward&apos;s view of whether the change is wise. It is never a ground to refuse a bill.</p>
        </section>
      ) : null}

      {review.lawChanges.length > 0 ? (
        <>
          <Section>The law, before and after</Section>
          {review.lawChanges.map((c) => (
            <LawChange key={c.file} change={c} onNavigate={onNavigate} />
          ))}
        </>
      ) : null}

      {review.files.length > 0 ? (
        <>
          <Section>Files the bill changes</Section>
          <Files files={review.files} />
        </>
      ) : null}

      <p style={{ ...small, marginTop: 14 }}>
        {review.model ? `Reviewed by ${review.model} on ${shortDate(review.at)}.` : `Stopped on ${shortDate(review.at)}.`}{" "}
        {review.costMicros > 0 ? `This review cost the treasury ${dollars(review.costMicros)}.` : "This review cost nothing."}
      </p>
    </div>
  );
}

function Trail({ bill }: { bill: Bill }) {
  const outcomeAt = new Map(bill.reviews.map((r) => [r.at, r.outcome]));
  return (
    <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {bill.trail.map((t, i) => (
        <li key={`${t.step}:${t.at}:${i}`} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "7px 0", borderTop: `1px solid ${C.rule}` }}>
          <span style={{ flex: 1, font: `500 14px/1.45 ${FONT}`, color: C.ink }}>{trailWords(t.step, outcomeAt.get(t.at) ?? null, bill.act?.number ?? null)}</span>
          <span style={{ font: `500 12.5px/1.45 ${FONT}`, color: C.muted, fontVariantNumeric: "tabular-nums" }}>
            {shortDate(t.at)}, {clockTime(t.at)}
          </span>
        </li>
      ))}
    </ol>
  );
}

function BillView({ bill, onNavigate, head = true }: { bill: Bill; onNavigate?(page: DrawerPage): void; head?: boolean }) {
  const reviews = [...bill.reviews].reverse();
  const [newest, ...earlier] = reviews;
  const commit = bill.act ? commitUrl(bill.url, bill.act.sha) : null;
  return (
    <article aria-label={`The bill, pull request ${bill.pr}`}>
      {head ? (
        <p style={{ ...body, margin: "0 0 10px", display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 8px" }}>
          <span style={{ fontWeight: 700 }}>Pull request {bill.pr}</span>
          <span style={{ font: `600 13px/1.4 ${FONT}`, color: C.muted }}>{billStateWords(bill)}</span>
        </p>
      ) : null}
      {bill.stalled && bill.state === "merged" ? (
        <Panel role="status" style={{ marginBottom: 12 }}>
          {stalledWords(bill.stalled.step)}
        </Panel>
      ) : null}

      {newest ? <ReviewView review={newest} onNavigate={onNavigate} /> : <p style={{ ...small, marginBottom: 6 }}>The steward has not reviewed this bill yet.</p>}

      {earlier.length > 0 ? (
        <details style={{ marginTop: 14 }}>
          <summary style={{ ...small, cursor: "pointer", color: C.ink, fontWeight: 600 }}>
            {earlier.length === 1 ? "An earlier review" : `${earlier.length} earlier reviews`}
          </summary>
          {earlier.map((r) => (
            <div key={`${r.at}:${r.headSha}`} style={{ marginTop: 12, paddingTop: 10, borderTop: `1px solid ${C.rule}` }}>
              <ReviewView review={r} onNavigate={onNavigate} />
            </div>
          ))}
        </details>
      ) : null}

      <Section>Steps</Section>
      <Trail bill={bill} />
      <p style={{ ...small, marginTop: 10, display: "flex", flexWrap: "wrap", gap: "4px 16px" }}>
        <External href={bill.url}>{`Pull request ${bill.pr} on GitHub`}</External>
        {bill.act && commit ? <External href={commit}>{`Act ${bill.act.number}'s commit, ${shortSha(bill.act.sha)}`}</External> : null}
      </p>
    </article>
  );
}

/** Every bill for a petition, newest first. The newest shows in full; older ones open on a press. */
export default function Bills({ bills, onNavigate }: { bills: readonly Bill[]; onNavigate?(page: DrawerPage): void }) {
  if (bills.length === 0) return null;
  const [newest, ...older] = [...bills].reverse();
  return (
    <section aria-label={bills.length === 1 ? "The bill" : "The bills"}>
      <Section>{bills.length === 1 ? "The bill" : "The bills"}</Section>
      <BillView bill={newest!} onNavigate={onNavigate} />
      {older.map((b) => (
        <details key={b.pr} style={{ marginTop: 18, paddingTop: 10, borderTop: `1px solid ${C.rule}` }}>
          <summary style={{ ...body, margin: 0, cursor: "pointer" }}>
            <span style={{ fontWeight: 700 }}>Pull request {b.pr}</span>
            <span style={{ marginLeft: 8, font: `600 13px/1.4 ${FONT}`, color: C.muted }}>{billStateWords(b)}</span>
          </summary>
          <div style={{ marginTop: 10 }}>
            <BillView bill={b} onNavigate={onNavigate} head={false} />
          </div>
        </details>
      ))}
    </section>
  );
}
