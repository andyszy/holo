"use client";

/**
 * The notices' state: what raises one (a site claimed, a build landed, a chat
 * post from someone else, an act proclaimed), how long each stays, and what its button does.
 * Everything here runs on a server update or a press, never once a frame.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { type Channel, type Me, type WorldObject, watchChat, watchMyGift, watchObjects, watchProclamations, watchRefusals, watchSites, watchWaitingChecks } from "@/net";
import type { HoloSound } from "../../engine";
import {
  actNotices,
  addChat,
  CHANNELS,
  freshPosts,
  freshWaiting,
  giftText,
  groupByBuild,
  landedText,
  type Notice,
  ONCE_KEY,
  pushNotice,
  readShown,
  WAITING_TEXT,
  withoutGoneSites,
  withoutTakenDown,
  writeShown,
} from "./noticeRules";

/** The ids of once-only notices already shown in this browser. */
export function shownOnce(): Set<string> {
  try {
    return readShown(window.localStorage.getItem(ONCE_KEY));
  } catch {
    return new Set();
  }
}

export function markShown(ids: string[]): boolean {
  try {
    const shown = shownOnce();
    for (const id of ids) shown.add(id);
    window.localStorage.setItem(ONCE_KEY, writeShown(shown));
    return true;
  } catch {
    return false;
  }
}

export interface Notices {
  notices: Notice[];
  /** HoloView adds a notice for each new claim. */
  addSite(text: string, siteId: string): void;
  dismiss(id: number): void;
  /** Look up one part of a build while it is still in the world. */
  objectNow(id: string): WorldObject | undefined;
}

/**
 * @param shownChannel the channel the drawer is showing now, if any: its posts raise no notice, and its
 *   notices leave when the drawer opens on it.
 */
export function useNotices(sound: { current: HoloSound | null }, me: Me | undefined, shownChannel: Channel | null): Notices {
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextId = useRef(1);
  const myName = useRef<string | null>(null);
  const shown = useRef<Channel | null>(null);
  const objects = useRef(new Map<string, WorldObject>());

  useEffect(() => {
    myName.current = me ? me.name : null;
  }, [me]);

  useEffect(() => {
    shown.current = shownChannel;
  }, [shownChannel]);
  // The drawer opening on a channel answers that channel's notices: they leave (adjusted while rendering).
  const [answered, setAnswered] = useState<Channel | null>(null);
  if (answered !== shownChannel) {
    setAnswered(shownChannel);
    if (shownChannel && notices.some((n) => n.kind === "chat" && n.channel === shownChannel)) {
      setNotices(notices.filter((n) => !(n.kind === "chat" && n.channel === shownChannel)));
    }
  }

  const addSite = useCallback((text: string, siteId: string) => {
    const id = nextId.current++;
    setNotices((q) => pushNotice(q, { id, kind: "site", text, siteId }));
  }, []);

  const dismiss = useCallback((id: number) => setNotices((q) => q.filter((n) => n.id !== id)), []);
  const objectNow = useCallback((id: string) => objects.current.get(id), []);

  // A site can expire between updates.
  useEffect(() => {
    let timer: number;
    const stop = watchSites((rows) => {
      window.clearTimeout(timer);
      const prune = () => {
        const now = Date.now();
        const live = rows.filter((s) => s.expiresAt > now);
        const ids = new Set(live.map((s) => s.id));
        setNotices((q) => withoutGoneSites(q, ids));
        if (live.length) timer = window.setTimeout(prune, Math.min(...live.map((s) => s.expiresAt)) - now);
      };
      prune();
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []);

  // Start quietly. A burst gets one card; the drawer has the rest.
  useEffect(() => {
    let latest: string | null | undefined;
    return watchRefusals(([row]) => {
      if (row && latest !== undefined && latest !== row.id) {
        const id = nextId.current++;
        setNotices(q => pushNotice(q.filter(n => n.kind !== "refusal"), { id, kind: "refusal", text: `${row.lead} · ${row.reason}` }));
      }
      latest = row?.id ?? null;
    });
  }, []);

  // Built things landing after the page opened: one notice per build.
  useEffect(() => {
    let seen: Set<string> | null = null;
    return watchObjects((rows) => {
      objects.current = new Map(rows.map((o) => [o.id, o]));
      if (seen) {
        const known = seen;
        // Only public things: signing in makes citizens-only things visible, and they did not just land.
        const fresh = rows.filter((o) => !known.has(o.id) && o.visibility === "public" && o.name);
        const groups = groupByBuild(fresh);
        if (groups.length > 0) {
          const added = groups.map((g): Notice => ({
            id: nextId.current++,
            kind: "landed",
            objectIds: g.map((o) => o.id),
            text: landedText(g.map((o) => o.name!)),
          }));
          setNotices((q) => added.reduce((list, n) => pushNotice(list, n), q));
          sound.current?.play("chime");
        }
      }
      seen = new Set([...(seen ?? []), ...rows.map((o) => o.id)]);
    });
  }, [sound]);

  // Chat posts from someone else, after the page opened. No sound: the chime belongs to things landing.
  useEffect(() => {
    const stops = CHANNELS.map((channel) => {
      let seen: Set<string> | null = null;
      return watchChat(channel, (posts) => {
        if (seen) {
          const fresh = freshPosts(posts, seen, myName.current);
          if (fresh.length > 0 && shown.current !== channel) {
            const id = nextId.current++;
            setNotices((q) => addChat(q, id, channel, fresh));
          }
        }
        // A post taken down after its notice went up: the notice quoting it leaves.
        if (posts.some((p) => p.takenDown !== null)) setNotices((q) => {
          const kept = withoutTakenDown(q, posts);
          return kept.length === q.length ? q : kept;
        });
        seen = new Set([...(seen ?? []), ...posts.map((p) => p.id)]);
      });
    });
    return () => stops.forEach((s) => s());
  }, []);

  // Acts proclaimed after the page opened: one notice each, to everyone present, with the chime of things landing.
  useEffect(() => {
    const shownActs = new Set<string>();
    return watchProclamations((acts) => {
      const added = actNotices(acts, shownActs, process.env.NEXT_PUBLIC_COMMIT, () => nextId.current++);
      if (added.length === 0) return;
      setNotices((q) => added.reduce((list, n) => pushNotice(list, n), q));
      sound.current?.play("chime");
    });
  }, [sound]);

  // Alert once per event and citizen; Profile keeps the case after the alert fades.
  useEffect(() => {
    if (!me?.repairNotices?.length) return;
    const shown = shownOnce();
    const fresh = me.repairNotices.filter((n) => !shown.has(`${me.id}:${n.last}`));
    if (!fresh.length) return;
    markShown(fresh.map((n) => `${me.id}:${n.last}`));
    const id = nextId.current++;
    const text = fresh.length === 1 ? `Repair ${fresh[0]!.state}: ${fresh[0]!.name}` : `${fresh.length} repair notices in Profile`;
    setNotices((q) => pushNotice(q.filter((n) => n.kind !== "repair"), { id, kind: "repair", text, citizen: me.id }));
  }, [me]);

  // Once ever: a plan from the citizen's agent waiting for balance, and the gift they arrived with.
  const signedIn = me ? me.name : null;
  useEffect(() => {
    if (!signedIn) return;
    const stopWaiting = watchWaitingChecks((waiting) => {
      if (!waiting) return;
      const fresh = freshWaiting(waiting.plans, shownOnce());
      if (fresh.length === 0) return;
      markShown(fresh.map((p) => p.id));
      const added = fresh.map((p): Notice => ({ id: nextId.current++, kind: "waiting", key: p.id, text: WAITING_TEXT }));
      setNotices((q) => added.reduce((list, n) => pushNotice(list, n), q));
    });
    const stopGift = watchMyGift((gift) => {
      if (!gift || shownOnce().has(gift.id)) return;
      markShown([gift.id]);
      const id = nextId.current++;
      setNotices((q) => pushNotice(q, { id, kind: "gift", key: gift.id, text: giftText(gift.from, gift.micros) }));
    });
    return () => {
      stopWaiting();
      stopGift();
    };
  }, [signedIn]);

  return { notices: notices.filter((n) => n.kind !== "repair" || n.citizen === me?.id), addSite, dismiss, objectNow };
}
