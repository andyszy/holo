"use client";

/**
 * The fuller card for a person, an agent or the steward, opened by a click or
 * a tap on them in the world (src/world/beings/hookup.ts `pickAt`). It hangs
 * over the caption of what was clicked, with a small notch pointing at it, and
 * follows it as the view moves; near the top of the screen it hangs below the
 * thing. ×, Esc or a press anywhere else puts it away; one at a time. Dark and
 * solid like the inspector's card, never glass.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

import type { Me, Site } from "@/net";
import type { HoloView } from "../../engine";
import type { BeingPick } from "@/world/beings/hookup";
import { FONT, Icon, unfocus } from "../kit";
import { StatusMark, type StatusKind } from "../StatusMark";
import { AgentFacts, DARK_TONE, type FactsActions, PersonFacts, StewardFacts } from "../StatusFacts";
import { agentTitle, presentNames, seen, stewardStatus } from "../status";
import { useNow } from "../drawer/useNow";
import { useStatusWorld } from "../useStatusWorld";
import { EDGE, panel, Z_PANEL } from "./style";

/** What the card shows: a pick from the world, or a person reached from an agent's card ("About mika"). */
export type CardSubject = BeingPick | { kind: "person"; citizen: string | null; name: string };

/** Space kept between the card and the caption it hangs over, and the notch's size. */
const GAP = 12;
const NOTCH = 10;

export default function BeingCard({
  subject,
  view,
  me,
  sites,
  actions,
  onClose,
}: {
  subject: CardSubject;
  view: HoloView;
  me: Me;
  sites: readonly Site[];
  actions: FactsActions;
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const notch = useRef<HTMLDivElement>(null);
  const now = useNow(1000);
  const world = useStatusWorld();

  // Follow what was clicked, once a frame, without rendering again.
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      frame = window.requestAnimationFrame(place);
      const el = ref.current;
      const a = view.beings.anchor();
      if (!el) return;
      if (!a) {
        el.style.visibility = "hidden";
        return;
      }
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.min(Math.max(EDGE, a.x - w / 2), vw - EDGE - w);
      const above = a.top - GAP - h >= EDGE;
      const top = above ? a.top - GAP - h : Math.min(vh - EDGE - h, a.under + GAP + 14);
      el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
      el.style.visibility = "visible";
      const n = notch.current;
      if (n) {
        const nx = Math.min(Math.max(16, a.x - left), w - 16);
        n.style.left = `${(nx - NOTCH / 2).toFixed(1)}px`;
        n.style.top = above ? `${h - NOTCH / 2}px` : `${-NOTCH / 2}px`;
      }
    };
    place();
    return () => window.cancelAnimationFrame(frame);
  }, [view]);

  // The keyboard comes to the card, so Tab reaches its links; Esc puts it away.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    // A press on the world is the world's to judge (it may open another card); a press anywhere else puts this one away.
    const onDown = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("[data-being-card]") || el?.closest(".holo-root")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);

  let title: string;
  let mark: StatusKind;
  let markLabel: string | undefined;
  let body: ReactNode;
  if (subject.kind === "steward") {
    const status = stewardStatus(world.sky);
    title = "the steward";
    mark = status.kind;
    markLabel = status.words.toLowerCase();
    body = <StewardFacts world={world} tone={DARK_TONE} actions={actions} />;
  } else if (subject.kind === "person") {
    title = subject.name;
    mark = presentNames(world.presence, now).has(subject.name) ? "here" : "away";
    body = <PersonFacts name={subject.name} world={world} me={me} now={now} tone={DARK_TONE} />;
  } else {
    const row = world.atWork.find((r) => r.id === subject.id) ?? null;
    const live = row && seen(row, now) ? row : null;
    const held = live && me && live.name === me.name ? (world.mine.find((k) => k.atWork === live.id)?.waiting ?? false) : false;
    title = live ? agentTitle(live.name, live.called) : subject.title;
    mark = held ? "waiting" : live ? (live.act === "site" || live.act === "check" ? "working" : "here") : subject.mark;
    body = (
      <AgentFacts
        row={live}
        person={live?.name ?? null}
        sites={sites}
        now={now}
        tone={DARK_TONE}
        actions={actions}
        fallback={held ? "Plan held · balance short" : subject.words.split(" · ").slice(1).join(" · ")}
      />
    );
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      className="chrome-in"
      data-being-card=""
      style={{
        ...panel,
        position: "fixed",
        left: 0,
        top: 0,
        visibility: "hidden",
        width: `min(320px, calc(100vw - ${2 * EDGE}px))`,
        padding: "14px 16px 14px",
        zIndex: Z_PANEL,
        outline: "none",
        overflow: "visible",
      }}
    >
      <div ref={notch} aria-hidden style={{ position: "absolute", width: NOTCH, height: NOTCH, transform: "rotate(45deg)", background: "rgba(10,14,20,0.86)", borderRadius: 2 }} />
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <h2 style={{ flex: 1, minWidth: 0, margin: 0, font: `700 17px/1.3 ${FONT}`, overflowWrap: "anywhere" }}>
          {title} <StatusMark kind={mark} label={markLabel} />
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={(e) => {
            unfocus(e);
            onClose();
          }}
          style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "center", width: 26, height: 26, margin: "-3px -6px 0 0", padding: 0, border: 0, borderRadius: 7, background: "none", color: "#fff", cursor: "pointer" }}
        >
          <Icon size={16}>
            <path d="M6 6l12 12M18 6 6 18" />
          </Icon>
        </button>
      </div>
      <div style={{ marginTop: 2, fontSize: 14 }}>{body}</div>
      {subject.kind === "steward" && actions.talk ? (
        <button
          type="button"
          onClick={(e) => {
            unfocus(e);
            actions.talk!();
          }}
          style={{ marginTop: 14, padding: "7px 16px", border: "1.5px solid rgba(255,255,255,0.85)", borderRadius: 999, background: "none", color: "#fff", font: `650 14px/1.3 ${FONT}`, cursor: "pointer" }}
        >
          Talk with the steward
        </button>
      ) : null}
    </div>
  );
}
