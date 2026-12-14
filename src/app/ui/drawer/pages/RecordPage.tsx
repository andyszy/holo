"use client";

/**
 * The builds in the world's record, newest first. A build that was taken down
 * keeps its place, with who made it, when, and the public notice. The
 * sovereign can take a build down or put it back from here.
 *
 * Opened at one build (from the inspector's "Open its record"), it shows that
 * build: what it placed, who made it, when, the agent key and the model.
 */
import { useEffect, useState } from "react";

import { type Me, type RecordBuild, type ThingRecord, watchRecord, watchThingRecord } from "@/net";
import { FONT, whenPosted } from "../../kit";
import { C, Empty, PageHead, TextButton } from "../parts";
import type { DrawerPage } from "../Drawer";
import { NoticeLine, TakedownControl } from "../Takedown";
import { useNow } from "../useNow";

function title(b: { takenDown: unknown; names: string[] }): string {
  if (b.takenDown) return "A build";
  if (b.names.length === 0) return "Removed things";
  return b.names.join(", ");
}

/** "Dec 14, 2026, 3:42 pm". */
function dateAndTime(ms: number): string {
  return `${new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}, ${new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toLowerCase()}`;
}

export default function RecordPage({ me, event, onNavigate }: { me: Me; event?: string; onNavigate(page: DrawerPage | null): void }) {
  const now = useNow(60_000);
  const [builds, setBuilds] = useState<RecordBuild[] | undefined>(undefined);
  useEffect(() => watchRecord(setBuilds), []);
  const sovereign = me?.role === "sovereign";

  if (event) return <OneBuild event={event} builds={builds} sovereign={sovereign} now={now} onNavigate={onNavigate} />;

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

type Built = Extract<ThingRecord, { kind: "built" }>;

/** One build. Its record from the server; while that is unavailable, its line in the newest builds, if it is there. */
function OneBuild({ event, builds, sovereign, now, onNavigate }: { event: string; builds: RecordBuild[] | undefined; sovereign: boolean; now: number; onNavigate(page: DrawerPage | null): void }) {
  const [record, setRecord] = useState<ThingRecord | null | undefined>(undefined);
  useEffect(() => watchThingRecord(event, setRecord), [event]);
  const listed = builds?.find((b) => b.id === event);
  const build: Pick<Built, "seq" | "at" | "by" | "names" | "takenDown"> & Partial<Pick<Built, "key" | "model" | "visibility">> | null =
    record?.kind === "built" ? record : (listed ?? null);
  const all = (
    <p style={{ margin: "22px 0 0", font: `500 14px/1.5 ${FONT}` }}>
      <TextButton onClick={() => onNavigate({ kind: "record" })}>All builds in the record</TextButton>
    </p>
  );

  if (!build) {
    return (
      <>
        <PageHead kicker="Record" title="A build" />
        {record === null ? <Empty>This build is not in the record you can see.</Empty> : null}
        {all}
      </>
    );
  }
  const audience = build.visibility === "citizens" ? "citizens" : build.visibility === "private" ? "only you" : "public";
  const facts: [string, string][] = [];
  if (build.by) facts.push(["Made by", build.by]);
  facts.push(["Built", dateAndTime(build.at)]);
  if (build.key) facts.push(["Agent key", build.key]);
  if (build.model) facts.push(["Model", build.model]);
  facts.push(["Number", `${build.seq} in the record`]);

  return (
    <>
      <PageHead kicker={`Record · ${audience} · permanent`} title={title(build)} />
      <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 16, rowGap: 6, margin: 0, font: `400 14.5px/1.5 ${FONT}`, color: C.ink }}>
        {facts.map(([k, v]) => (
          <div key={k} style={{ display: "contents" }}>
            <dt style={{ color: C.muted }}>{k}</dt>
            <dd style={{ margin: 0, overflowWrap: "anywhere" }}>{v}</dd>
          </div>
        ))}
      </dl>
      {build.takenDown ? <NoticeLine notice={build.takenDown} now={now} /> : null}
      {sovereign ? (
        <div style={{ display: "flex", flexWrap: "wrap", marginTop: 14 }}>
          <TakedownControl target={event} down={build.takenDown !== null} what="build" />
        </div>
      ) : null}
      {all}
    </>
  );
}
