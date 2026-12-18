"use client";

import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import type { Me } from "@/net";
import type { DrawerProps } from "./Drawer";
import { repairInbox } from "./repairInbox";
import { RepairTray } from "./pages/Repairs";
import { useMentions } from "./useMentions";
import { useDMs } from "./useDMs";
import { Button, ErrorLine, InlineLink, Section, body, small } from "./parts";
import { WAITING_TEXT } from "../chrome/noticeRules";

const empty = () => null;
const skip = () => empty;

export function useNotifications(me: Me, onNavigate: DrawerProps["onNavigate"]): { unread: boolean; content: ReactNode; messagesAvailable: boolean } {
  const id = me?.id;
  const name = me?.name;
  const hasCases = !!me?.repairNotices?.length;
  const store = useMemo(() => id && name ? repairInbox(id, name, hasCases) : null, [id, name, hasCases]);
  const snapshot = store?.getSnapshot ?? empty;
  const inbox = useSyncExternalStore(store?.subscribe ?? skip, snapshot, snapshot);
  const mentions = useMentions(me, onNavigate);
  const messages = useDMs(me, onNavigate);
  return {
    messagesAvailable: messages.available,
    unread: messages.unread || mentions.unread || (!!inbox && (inbox.rows.some(n => !inbox.read.has(n.last)) || inbox.waiting.some(plan => !inbox.read.has(plan)))),
    content: me && inbox && store && (
      <>
        {messages.content}
        {mentions.content}
        <p style={small}>Read marks for repairs and waiting checks are private to your account in this browser, not synced across devices. Clearing browser data removes them.</p>
        {inbox.temporary && <ErrorLine>Browser storage unavailable. Read marks may disappear when you close the drawer.</ErrorLine>}
        {inbox.waiting.length > 0 && (
          <section style={body}>
            <Section>Waiting for balance</Section>
            {inbox.waiting.map((plan, i) => (
              <p key={plan}>
                {inbox.waiting.length > 1 ? `${i + 1}. ` : ""}{WAITING_TEXT}{" "}
                {inbox.read.has(plan) ? "Read" : (
                  <><strong>Unread</strong> · <InlineLink onClick={() => store.markRead({ last: plan })}>Mark read</InlineLink></>
                )}
              </p>
            ))}
            <Button onClick={() => onNavigate({ kind: "billing" })}>Open Billing</Button>
          </section>
        )}
        <RepairTray inbox={hasCases ? inbox : null} store={store} onProfile={() => onNavigate({ kind: "profile" })} />
      </>
    ),
  };
}
