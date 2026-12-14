"use client";

import { useEffect, useState } from "react";

import { type Books, watchBooks } from "@/net";
import { FONT, usdFromCents } from "../../kit";
import { C, PageHead, body, small } from "../parts";

function Figure({ name, value }: { name: string; value: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ font: `500 13px/1.4 ${FONT}`, color: C.muted }}>{name}</div>
      <div style={{ font: `700 24px/1.25 ${FONT}`, fontVariantNumeric: "tabular-nums", color: C.ink, marginTop: 2 }}>{value}</div>
    </div>
  );
}

export default function ClerksPage() {
  // Undefined until the server answers.
  const [answer, setAnswer] = useState<Books | null | undefined>(undefined);
  useEffect(() => watchBooks(setAnswer), []);
  const books = answer && answer.open ? answer : answer === undefined ? undefined : null;

  return (
    <>
      <PageHead kicker="Public · paid by the treasury" title="The steward's clerks" />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, padding: "14px 0", borderTop: `1px solid ${C.rule}`, borderBottom: `1px solid ${C.rule}` }}>
        <Figure name="Treasury" value={books ? usdFromCents(books.treasuryCents) : "—"} />
        <Figure name="Reserve" value={books ? usdFromCents(books.reserveCents) : "—"} />
      </div>
      {books === null ? <p style={{ ...small, marginTop: 10 }}>Payments are not open yet.</p> : null}
      <p style={{ ...body, marginTop: 20 }}>
        The steward has sent no clerks yet. When it does, each one is listed here with what it was for, its model and what it cost the treasury.
      </p>
      <p style={{ ...small, marginTop: 20 }}>The reserve is walled off and shown for the record; only the steward can spend it, and only if the treasury runs dry.</p>
    </>
  );
}
