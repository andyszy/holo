"use client";

import { useEffect, useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { connect, type Me } from "@/net";
import { api } from "../../../../convex/_generated/api";
import { clockTime, plainError, shortDate } from "../kit";
import { firstLine } from "../chrome/noticeRules";
import type { DrawerProps } from "./Drawer";
import { Button, C, ErrorLine, Panel, Section, small } from "./parts";

type MentionInbox = FunctionReturnType<typeof api.chat.mentions>;

export function useMentions(me: Me, onNavigate: DrawerProps["onNavigate"]) {
  const owner = me?.id;
  const [inbox, setInbox] = useState<MentionInbox>(null);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState(owner);
  if (owner !== account) {
    setAccount(owner);
    setInbox(null);
    setError(null);
  }
  useEffect(() => {
    if (!owner) return;
    const conn = connect();
    if (!conn) return;
    return conn.client.onUpdate(api.chat.mentions, {}, (value) => {
      setError(null);
      setInbox(value);
    }, (e) => {
      setInbox(null);
      setError(plainError(e));
    });
  }, [owner]);

  if (!owner) return { unread: false, content: null };
  if (error) return { unread: false, content: <ErrorLine>Could not load mentions: {error}</ErrorLine> };
  return mentionSource(owner, inbox, onNavigate);
}

export function mentionSource(owner: NonNullable<Me>["id"], inbox: MentionInbox, onNavigate: DrawerProps["onNavigate"]) {
  if (!inbox || inbox.owner !== owner || !inbox.items.length) return { unread: false, content: null };
  return {
    unread: true,
    content: (
      <>
        <Section>Unread mentions</Section>
        <p style={small}>Opening a post clears its mention on all your devices.</p>
        {inbox.items.map((post) => (
          <Panel key={post.id} style={{ marginBottom: 8 }}>
            <strong>{post.by} mentioned you in #general</strong>
            <p style={small}>{shortDate(post.at)} · {clockTime(post.at)}</p>
            <p style={{ ...small, color: C.ink, overflowWrap: "anywhere", margin: "6px 0 10px" }}>{firstLine(post.text)}</p>
            <Button onClick={() => onNavigate({ kind: "channel", channel: "general", postId: post.id })}>Open post</Button>
          </Panel>
        ))}
        {inbox.more ? <p style={small}>Open a post to see the next unread mention.</p> : null}
      </>
    ),
  };
}
