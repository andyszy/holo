"use client";

/**
 * What a person, an agent or the steward is doing, as the fuller card says it
 * (the world's card, src/app/ui/chrome/BeingCard.tsx) and as a row in the
 * drawer opens in place to say it. Only what is public already: presence, the
 * Citizens list, the agents at work, the live sites, a landed build's record
 * and the steward's sky. The signed-in citizen's own quiet and waiting agents
 * are added under their own name only.
 */
import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react";

import { type Me, type Site, type ThingRecord, watchObjects, watchThingRecord, type WorldObject } from "@/net";
import { FONT, shortDate, usdFromCents } from "./kit";
import { StatusMark } from "./StatusMark";
import { agentCalled, agentDoing, agentMark, agentsOf, agentTitle, ago, type AgentLine, type AtWorkRow, presentNames, seen, stewardStatus, timeLeft } from "./status";
import type { StatusWorld } from "./useStatusWorld";

/** The colours a place gives these facts: muted text, links, the budget bar's track and fill. */
export interface FactsTone {
  /** Which button look the place uses: the dark card's quiet outline, or the drawer's own. */
  button: "card" | "drawer";
  muted: string;
  link: string;
  track: string;
  fill: string;
}

export const DARK_TONE: FactsTone = { button: "card", muted: "rgba(255,255,255,0.7)", link: "#fff", track: "rgba(255,255,255,0.2)", fill: "#fff" };

/** What a card or a row may ask the page to do. */
export interface FactsActions {
  /** Point the view at a site; absent when there is no world. */
  showSite?(site: Site): void;
  /** Open a person's facts in place of these. */
  aboutPerson?(name: string): void;
  /** Open a petition's page on the docket. */
  openPetition?(number: number): void;
  /** Open the steward's page. */
  talk?(): void;
}

const kicker = (tone: FactsTone): CSSProperties => ({ margin: "10px 0 3px", font: `700 11px/1.4 ${FONT}`, letterSpacing: "0.07em", textTransform: "uppercase", color: tone.muted });
/** The drawer's quiet outline button, small (src/app/ui/drawer/parts.tsx keeps the same look). */
const drawerButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  minHeight: 30,
  padding: "0 12px",
  borderRadius: 999,
  border: "1px solid color-mix(in srgb, var(--d-ink) 30%, transparent)",
  color: "var(--d-ink)",
  font: `600 13px/1 ${FONT}`,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

/** One action, as a button in the place's own look. */
export function ActionButton({ tone, onClick, children }: { tone: FactsTone; onClick(): void; children: ReactNode }) {
  return (
    <button type="button" className={tone.button === "card" ? "card-btn" : "drawer-btn"} style={tone.button === "card" ? undefined : drawerButton} onClick={onClick}>
      {children}
    </button>
  );
}

/** The actions, in one row at the bottom, left-aligned, 8 px apart. */
export function Actions({ children }: { children: ReactNode }) {
  return <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>{children}</div>;
}

/** One agent on a line: mark, name, and what it is doing. */
export function AgentRow({ line, tone }: { line: AgentLine; tone: FactsTone }) {
  return (
    <span style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
      <span style={{ width: 12, flex: "none", textAlign: "center" }}>
        <StatusMark kind={line.kind} />
      </span>
      <span style={{ fontWeight: 650, flex: "none", maxWidth: "60%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{line.name}</span>
      <span style={{ color: tone.muted, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{line.words}</span>
    </span>
  );
}

/** A person's facts: status in words, what the Citizens page says of them, their agents. */
export function PersonFacts({ name, world, me, now, tone, header }: { name: string; world: StatusWorld; me: Me; now: number; tone: FactsTone; header?: boolean }) {
  const here = presentNames(world.presence, now).has(name);
  const citizen = world.citizens?.find((c) => c.name === name);
  const mine = me?.name === name;
  const agents = agentsOf(name, world.atWork, now, mine ? world.mine : null);
  const since = citizen ? [`Citizen since ${shortDate(citizen.foundedAt)}`, citizen.role === "sovereign" ? "the sovereign" : citizen.invitedBy ? `invited by ${citizen.invitedBy}` : ""].filter(Boolean).join(" · ") : "";
  return (
    <>
      {header !== false ? <p style={{ margin: 0 }}>{here ? "In the world now" : "Away"}</p> : null}
      {since ? <p style={{ margin: header === false ? 0 : "2px 0 0", color: tone.muted }}>{header === false ? `${here ? "In the world now" : "Away"} · ${since}` : since}</p> : null}
      {agents.length > 0 ? (
        <>
          <p style={kicker(tone)}>Agents · {agents.length}</p>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 3 }}>
            {agents.map((a) => (
              <li key={a.id}>
                <AgentRow line={a} tone={tone} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

/** The live site an agent's row names, by its stakes. */
export function siteOf(row: Pick<AtWorkRow, "site">, sites: readonly Site[]): Site | null {
  const s = row.site;
  if (!s) return null;
  return sites.find((t) => Math.abs(t.x - s.x) < 0.01 && Math.abs(t.z - s.z) < 0.01) ?? null;
}

/** The build an agent just landed, by where it stands and who made it, and the model its record names; null when none does. */
function useLandedModel(row: AtWorkRow | null, person: string | null): string | null {
  const place = row?.act === "commit" ? row.place : null;
  const [objects, setObjects] = useState<WorldObject[]>([]);
  useEffect(() => (place ? watchObjects(setObjects) : undefined), [place]);
  const id = useMemo(() => {
    if (!place || !person) return null;
    let best = 2;
    let found: string | null = null;
    for (const o of objects) {
      if (o.by !== person || !o.createdBy) continue;
      const d = Math.hypot(o.position.x - place.x, o.position.z - place.z);
      if (d < best) {
        best = d;
        found = o.id;
      }
    }
    return found;
  }, [objects, place, person]);
  const [record, setRecord] = useState<{ id: string; value: ThingRecord | null | undefined } | null>(null);
  useEffect(() => (id ? watchThingRecord(id, (value) => setRecord({ id, value })) : undefined), [id]);
  return id && record?.id === id && record.value ? record.value.model : null;
}

/** An agent's facts: what it is doing and how long ago, its site and time left, the model a landed build names. */
export function AgentFacts({ row, person, sites, now, tone, actions, header, fallback }: {
  row: AtWorkRow | null;
  person: string | null;
  sites: readonly Site[];
  now: number;
  tone: FactsTone;
  actions: FactsActions;
  header?: boolean;
  /** What to say with no row (the demo's made-up twinkles). */
  fallback?: string;
}) {
  const site = row ? siteOf(row, sites) : null;
  const model = useLandedModel(row, person);
  const doing = row ? `${agentDoing(row.act, person)}${row.act === "person" ? "" : ` · ${ago(now - row.at)}`}` : (fallback ?? "");
  return (
    <>
      {header !== false && doing ? <p style={{ margin: 0 }}>{doing.charAt(0).toUpperCase() + doing.slice(1)}</p> : null}
      {site ? (
        <>
          <p style={kicker(tone)}>Its site</p>
          <p style={{ margin: 0 }}>
            <span style={{ fontWeight: 650 }}>{site.title}</span>
            <span style={{ color: tone.muted }}> · {timeLeft(site.doneAbout - now)}</span>
          </p>
        </>
      ) : null}
      {model ? (
        <>
          <p style={kicker(tone)}>Model</p>
          <p style={{ margin: 0 }}>
            {model}
            <span style={{ color: tone.muted }}> · as the agent stated</span>
          </p>
        </>
      ) : null}
      {(site && actions.showSite) || (person && actions.aboutPerson) ? (
        <Actions>
          {site && actions.showSite ? <ActionButton tone={tone} onClick={() => actions.showSite!(site)}>Show the site</ActionButton> : null}
          {person && actions.aboutPerson ? <ActionButton tone={tone} onClick={() => actions.aboutPerson!(person)}>About {person}</ActionButton> : null}
        </Actions>
      ) : null}
    </>
  );
}

/** The steward's facts: status in words, what is on its desk, the month's spending, the way to talk with it. */
export function StewardFacts({ world, tone, actions, header }: { world: StatusWorld; tone: FactsTone; actions: FactsActions; header?: boolean }) {
  const sky = world.sky;
  const status = stewardStatus(sky);
  const share = sky && sky.budgetCents > 0 ? Math.min(1, sky.spentCents / sky.budgetCents) : 0;
  return (
    <>
      {header !== false ? <p style={{ margin: 0 }}>{status.words}</p> : null}
      {status.petition !== null ? (
        <>
          <p style={kicker(tone)}>On its desk</p>
          <p style={{ margin: 0 }}>
            <span style={{ fontWeight: 650 }}>{status.desk === "bill" ? `The bill for petition ${status.petition}` : `Petition ${status.petition}`}</span>
            {status.title ? <span style={{ color: tone.muted }}> · {status.title}</span> : null}
          </p>
        </>
      ) : null}
      {sky && sky.budgetCents > 0 ? (
        <>
          <p style={kicker(tone)}>This month</p>
          <p style={{ margin: 0, fontVariantNumeric: "tabular-nums" }}>
            {usdFromCents(sky.spentCents)} <span style={{ color: tone.muted }}>of</span> {usdFromCents(sky.budgetCents)} <span style={{ color: tone.muted }}>spent · public books</span>
          </p>
          <div
            role="meter"
            aria-label="The steward's spending this month"
            aria-valuemin={0}
            aria-valuemax={sky.budgetCents / 100}
            aria-valuenow={sky.spentCents / 100}
            style={{ height: 4, borderRadius: 2, margin: "7px 0 2px", background: tone.track, overflow: "hidden" }}
          >
            <div style={{ width: `${(share * 100).toFixed(1)}%`, height: "100%", borderRadius: 2, background: tone.fill }} />
          </div>
        </>
      ) : null}
      {(status.petition !== null && actions.openPetition) || actions.talk ? (
        <Actions>
          {status.petition !== null && actions.openPetition ? <ActionButton tone={tone} onClick={() => actions.openPetition!(status.petition!)}>Open it on the docket</ActionButton> : null}
          {actions.talk ? <ActionButton tone={tone} onClick={() => actions.talk!()}>Talk with the steward</ActionButton> : null}
        </Actions>
      ) : null}
    </>
  );
}

/** For a card's header: an agent's title, mark and the words for its mark. */
export function agentHeader(row: AtWorkRow | null, now: number, fallback: { title: string; mark: AgentLine["kind"] }) {
  if (!row || !seen(row, now)) return fallback;
  return { title: agentTitle(row.name, row.called), mark: agentMark(row.act) };
}

export { agentCalled };
