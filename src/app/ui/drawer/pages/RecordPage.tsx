"use client";

/**
 * The builds in the world's record, newest first. A build that was taken down
 * keeps its place, with who made it, when, and the public notice. The
 * sovereign can take a build down or put it back from here.
 *
 * Opened at one build (from the inspector's "Open its record"), it shows that
 * build: what it placed, who made it, when, the agent key and the model.
 *
 * A build with something still standing has a Go button, which stands the
 * person in front of it and closes the drawer.
 */
import { type ReactNode, useEffect, useState } from "react";

import type { HoloView } from "../../../engine";
import { type Me, type RecordBuild, type ThingRecord, type WorldObject, watchObjects, watchRecord, watchThingRecord } from "@/net";
import { buildStandPoint } from "../../chrome/noticeRules";
import { FONT, whenPosted } from "../../kit";
import { Button, C, Empty, PageHead, TextButton } from "../parts";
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

/** The things a build made that still stand in the world this person can see. */
export function standingFrom(objects: readonly WorldObject[], build: string): WorldObject[] {
  return objects.filter((o) => o.createdBy === build);
}

/** "Go": stand in front of what the build made. Absent when nothing of it stands, or the world has not loaded. */
function GoButton({ build, objects, view, onClose }: { build: string; objects: readonly WorldObject[]; view: HoloView | null; onClose(): void }) {
  const standing = standingFrom(objects, build);
  if (!view || standing.length === 0) return null;
  return (
    <Button
      onClick={() => {
        const spot = buildStandPoint(standing, view.groundHeight, view.halfViewWidth());
        if (!spot) return;
        view.standAt(spot.stand[0], spot.stand[1], spot.look[0], spot.look[1]);
        onClose();
        view.focus();
      }}
    >
      Go
    </Button>
  );
}

export default function RecordPage({ me, event, view, onNavigate, onClose }: { me: Me; event?: string; view: HoloView | null; onNavigate(page: DrawerPage | null): void; onClose(): void }) {
  const now = useNow(60_000);
  const [builds, setBuilds] = useState<RecordBuild[] | undefined>(undefined);
  const [objects, setObjects] = useState<WorldObject[]>([]);
  useEffect(() => watchRecord(setBuilds), []);
  useEffect(() => watchObjects(setObjects), []);
  const sovereign = me?.role === "sovereign";

  if (event) return <OneBuild event={event} builds={builds} sovereign={sovereign} now={now} onNavigate={onNavigate} go={<GoButton build={event} objects={objects} view={view} onClose={onClose} />} />;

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
              <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 8 }}>
                <GoButton build={b.id} objects={objects} view={view} onClose={onClose} />
                {sovereign ? <TakedownControl target={b.id} down={b.takenDown !== null} what="build" /> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

type Built = Extract<ThingRecord, { kind: "built" }>;

/** One build. Its record from the server; while that is unavailable, its line in the newest builds, if it is there. */
function OneBuild({ event, builds, sovereign, now, onNavigate, go }: { event: string; builds: RecordBuild[] | undefined; sovereign: boolean; now: number; onNavigate(page: DrawerPage | null): void; go: ReactNode }) {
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
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
        {go}
        {sovereign ? <TakedownControl target={event} down={build.takenDown !== null} what="build" /> : null}
      </div>
      {all}
    </>
  );
}
