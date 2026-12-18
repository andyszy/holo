import { type RepairNotice, type RepairPage, watchRepairs, watchWaitingChecks } from "@/net";
import { ONCE_KEY } from "../chrome/noticeRules";
import { markShown, shownOnce } from "../chrome/useNotices";
import { plainError } from "../kit";

export interface Inbox {
  rows: RepairNotice[];
  waiting: string[];
  read: ReadonlySet<string>;
  more: boolean;
  loading: boolean;
  error?: string;
  temporary: boolean;
}

export function repairInbox(id: string, name: string, hasCases = true) {
  const prefix = `read:${id}:`;
  let read = new Set<string>();
  let waiting: string[] = [];
  let temporary = false;
  let snapshot: Inbox = { rows: [], waiting, read, more: false, loading: hasCases, temporary };
  const pages: RepairPage[] = [];
  const stops: (() => void)[] = [];
  let notify: (() => void) | undefined;
  let requested = 1;
  const revealed = new Set<string>();
  let failure: { index: number; message: string } | undefined;

  function publish() {
    const error = failure?.message;
    const morePages = pages.at(-1)?.isDone === false;
    // An old filing can receive a new ruling. Look past read pages until we
    // find an unread event, even when the drawer hasn't been opened.
    const rows: RepairNotice[] = [];
    let unread = false;
    let more = morePages;
    for (const [i, page] of pages.entries()) {
      for (const n of page.page) {
        if (!read.has(n.last)) {
          unread = true;
          revealed.add(n.id);
        }
        if (i < requested || revealed.has(n.id)) rows.push(n);
        else more = true;
      }
    }
    const loading = hasCases && !error && (!pages.length || (morePages && (pages.length < requested || !unread)));
    snapshot = { rows, waiting, read, more, loading, error, temporary };
    notify?.();
    if (loading && stops.length === pages.length) follow(pages.length, pages.at(-1)?.continueCursor ?? null);
  }

  function truncate(from: number) {
    if (failure && failure.index >= from) failure = undefined;
    pages.splice(from);
    for (const stop of stops.splice(from)) stop();
  }

  function follow(index: number, cursor: string | null) {
    let active = true;
    stops.push(() => { active = false; });
    const stop = watchRepairs(true, cursor, next => {
      if (!active) return;
      if (next.page.some(n => n.to !== name)) {
        truncate(0);
        failure = { index: 0, message: "Account changed. Reload notices." };
        publish();
        return;
      }
      const previous = pages[index];
      if (failure?.index === index) failure = undefined;
      if (previous?.continueCursor !== next.continueCursor || previous?.isDone !== next.isDone) truncate(index + 1);
      pages[index] = next;
      publish();
    }, e => {
      if (!active) return;
      failure = { index, message: plainError(e) };
      publish();
    });
    if (!active) stop();
    else stops[index] = () => { active = false; stop(); };
  }

  function loadRead() {
    const next = new Set<string>(temporary ? read : []);
    for (const token of shownOnce()) if (token.startsWith(prefix)) next.add(token.slice(prefix.length));
    read = next;
    publish();
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      notify = listener;
      const sync = (e: StorageEvent) => {
        if (e.key === ONCE_KEY || e.key === null) loadRead();
      };
      window.addEventListener("storage", sync);
      loadRead();
      let timer: number | undefined;
      const stopWaiting = watchWaitingChecks(result => {
        const refresh = () => {
          window.clearTimeout(timer);
          const now = Date.now();
          const plans = result?.plans.filter(p => p.state === "waiting" && p.expiresAt > now) ?? [];
          waiting = plans.map(p => p.id);
          if (plans.length) timer = window.setTimeout(refresh, Math.min(...plans.map(p => p.expiresAt)) - now);
          publish();
        };
        refresh();
      });
      return () => {
        notify = undefined;
        stopWaiting();
        window.clearTimeout(timer);
        window.removeEventListener("storage", sync);
        truncate(0);
      };
    },
    markRead(notice: { last: string }) {
      const next = new Set(read);
      next.add(notice.last);
      temporary = !markShown([prefix + notice.last]);
      read = next;
      publish();
    },
    more() {
      while (requested < pages.length && pages[requested]!.page.every(n => revealed.has(n.id))) requested++;
      requested++;
      publish();
    },
    retry() {
      truncate(0);
      publish();
    },
  };
}
