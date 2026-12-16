"use client";

/**
 * Every citizen, in two groups: here now, then away, each with their mark
 * (src/app/ui/StatusMark.tsx), the date they became a citizen and who invited
 * them. Under each person, their agents now at work, with mark and words;
 * under your own name, your quiet keys too, which no one else sees. A row
 * opens in place to the same facts as the world's card. Public, as the
 * record is; visitors are never listed.
 */
import { Fragment, useState } from "react";

import type { HoloView } from "../../../engine";
import type { Me, Site } from "@/net";
import { FONT, shortDate } from "../../kit";
import { StatusMark } from "../../StatusMark";
import { AgentFacts, AgentRow, PersonFacts } from "../../StatusFacts";
import { agentsOf, presentNames } from "../../status";
import { SEEN_MS } from "../../status";
import { PersonIcon, TwinkleIcon, VisitorIcon } from "../../chrome/icons";
import { agentsInWords, citizensInWords, visitorsInWords } from "../../counts";
import { useCounts, useStatusWorld } from "../../useStatusWorld";
import { C, Empty, LIGHT_TONE, PageHead, Section } from "../parts";
import { useNow } from "../useNow";

const openPanel = { margin: "4px 0 6px", padding: "10px 14px", borderRadius: 10, background: C.wash, font: `400 14px/1.5 ${FONT}`, color: C.ink } as const;
const rowButton = { display: "flex", alignItems: "baseline", gap: 9, width: "100%", padding: "6px 8px", border: 0, borderRadius: 8, background: "none", color: C.ink, textAlign: "left", cursor: "pointer" } as const;

export default function CitizensPage({ me, sites, view, onClose }: { me: Me; sites: Site[]; view: HoloView | null; onClose(): void }) {
  const world = useStatusWorld();
  const counts = useCounts();
  const now = useNow(2000);
  const citizens = world.citizens;
  /** The open row: a person's name, or an agent's id. */
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen(open === id ? null : id);
  if (citizens === undefined) return <PageHead kicker="Public" title="Citizens" />;
  if (citizens === null)
    return (
      <>
        <PageHead kicker="Public" title="Citizens" />
        <Empty>The list of citizens could not be read.</Empty>
      </>
    );
  const present = presentNames(world.presence, now);
  const here = citizens.filter((c) => present.has(c.name));
  const away = citizens.filter((c) => !present.has(c.name));
  const actions = {
    showSite: view
      ? (site: Site) => {
          view.standAt(site.x, site.z + site.radius + 4, site.x, site.z);
          onClose();
        }
      : undefined,
  };
  const group = (title: string, list: typeof citizens) =>
    list.length === 0 ? null : (
      <>
        <Section>{`${title} · ${list.length.toLocaleString("en-US")}`}</Section>
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {list.map((c) => {
            const mine = me?.name === c.name;
            const agents = agentsOf(c.name, world.atWork, now, mine ? world.mine : null);
            const isOpen = open === c.name;
            return (
              <li key={c.name} style={{ borderTop: `1px solid ${C.rule}`, padding: "4px 0" }}>
                <button type="button" className="drawer-row" aria-expanded={isOpen} onClick={() => toggle(c.name)} style={{ ...rowButton, font: `400 15px/1.45 ${FONT}` }}>
                  <span style={{ width: 12, flex: "none", textAlign: "center" }}>
                    <StatusMark kind={present.has(c.name) ? "here" : "away"} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 650 }}>{c.name}</span>
                    {c.role === "sovereign" ? <span style={{ color: C.muted }}> · the sovereign</span> : c.invitedBy ? <span style={{ color: C.muted }}> · invited by {c.invitedBy}</span> : null}
                  </span>
                  <span style={{ flex: "none", color: C.muted, fontSize: 14 }}>{shortDate(c.foundedAt)}</span>
                </button>
                {isOpen ? (
                  <div style={openPanel}>
                    <PersonFacts name={c.name} world={world} me={me} now={now} tone={LIGHT_TONE} header={false} />
                  </div>
                ) : (
                  agents.length > 0 && (
                    <ul style={{ listStyle: "none", margin: "0 0 2px", padding: "0 0 0 22px" }}>
                      {agents.map((a) => (
                        <Fragment key={a.id}>
                          <li>
                            <button
                              type="button"
                              className="drawer-row"
                              aria-expanded={a.row ? open === a.id : undefined}
                              disabled={!a.row}
                              onClick={() => toggle(a.id)}
                              style={{ ...rowButton, padding: "3px 8px", font: `400 14px/1.45 ${FONT}`, cursor: a.row ? "pointer" : "default" }}
                            >
                              <AgentRow line={a} tone={LIGHT_TONE} />
                            </button>
                          </li>
                          {open === a.id && a.row ? (
                            <li style={openPanel}>
                              <AgentFacts row={a.row} person={c.name} sites={sites} now={now} tone={LIGHT_TONE} actions={actions} header={false} />
                            </li>
                          ) : null}
                        </Fragment>
                      ))}
                    </ul>
                  )
                )}
              </li>
            );
          })}
        </ul>
      </>
    );
  return (
    <>
      <PageHead kicker={`Public · ${citizens.length.toLocaleString("en-US")}`} title="Citizens" />
      {/* The pill's three counts in words, from the same place (src/app/ui/counts.ts). */}
      <div style={{ display: "grid", gap: 4, font: `400 15px/1.5 ${FONT}`, color: C.ink }}>
        <p style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <PersonIcon size={17} />
          {`${citizensInWords(counts.citizens ?? citizens.length)}, ${here.length.toLocaleString("en-US")} here now`}
        </p>
        <p style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <VisitorIcon size={17} />
          {visitorsInWords(counts.visitors)}
        </p>
        <p style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <TwinkleIcon size={17} />
          {agentsInWords(counts.agents)}
        </p>
        <p style={{ margin: "2px 0 0 25px", font: `400 13.5px/1.5 ${FONT}`, color: C.muted }}>
          {`An agent at work shows in the world as a small light in its person's colour, and fades ${SEEN_MS / 1000} seconds after it last did something.`}
        </p>
      </div>
      {group("Here now", here)}
      {group("Away", away)}
    </>
  );
}
