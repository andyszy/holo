"use client";

/**
 * The builds in the world's record, newest first. A build that was taken down
 * keeps its place, with who made it, when, and the public notice. The
 * sovereign can take a build down or put it back from here.
 */
import { useEffect, useState } from "react";

import { type Me, type RecordBuild, watchRecord } from "@/net";
import { FONT, whenPosted } from "../../kit";
import { C, Empty, PageHead } from "../parts";
import { NoticeLine, TakedownControl } from "../Takedown";
import { useNow } from "../useNow";

function title(b: RecordBuild): string {
  if (b.takenDown) return "A build";
  if (b.names.length === 0) return "Removed things";
  return b.names.join(", ");
}

export default function RecordPage({ me }: { me: Me }) {
  const now = useNow(60_000);
  const [builds, setBuilds] = useState<RecordBuild[] | undefined>(undefined);
  useEffect(() => watchRecord(setBuilds), []);
  const sovereign = me?.role === "sovereign";

  return (
    <>
      <PageHead kicker="Record · public · permanent" title="Builds in the record" />
      {builds === undefined ? null : builds.length === 0 ? (
        <Empty>Nothing has been built yet.</Empty>
      ) : (
        <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {builds.map((b) => (
            <li key={b.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8, padding: "10px 0", borderTop: `1px solid ${C.rule}` }}>
              <div style={{ flex: "1 1 0", minWidth: 0 }}>
                <span style={{ font: `700 14px/1.4 ${FONT}`, color: b.takenDown ? C.muted : C.ink, overflowWrap: "anywhere" }}>{title(b)}</span>
                <p style={{ margin: "1px 0 0", font: `500 12.5px/1.4 ${FONT}`, color: C.muted }}>
                  {b.by ? `by ${b.by} · ` : ""}
                  {whenPosted(b.at, now)} · no. {b.seq}
                </p>
                {b.takenDown ? <NoticeLine notice={b.takenDown} now={now} /> : null}
              </div>
              {sovereign ? <TakedownControl target={b.id} down={b.takenDown !== null} what="build" /> : null}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
