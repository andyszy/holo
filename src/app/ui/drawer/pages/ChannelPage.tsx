"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import { type ChatPost, connect, type Me, postChat, watchChat } from "@/net";
import { api } from "../../../../../convex/_generated/api";
import { LAW } from "../../../../../convex/law";
import { FONT, plainError, whenPosted } from "../../kit";
import { maxPostCharacters } from "../laws";
import { Button, C, Empty, ErrorLine, PageHead, Panel, JoinButtons, small } from "../parts";
import { NoticeLine, TakedownControl } from "../Takedown";
import { useNow } from "../useNow";
import { StatusMark } from "../../StatusMark";
import { presentNames } from "../../status";
import { useStatusWorld } from "../../useStatusWorld";

function Composer() {
  const max = maxPostCharacters();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = [...text].length;
  const over = length > max;
  const rows = Math.min(4, Math.max(1, text.split("\n").length + Math.floor(length / 52)));

  async function send() {
    if (busy || !text.trim() || over) return;
    setBusy(true);
    setError(null);
    try {
      await postChat("general", text);
      setText("");
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <textarea
          className="drawer-field"
          aria-label="Write to #general"
          placeholder="Write to #general…"
          rows={rows}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          style={{
            flex: 1,
            minWidth: 0,
            resize: "none",
            padding: "8px 12px",
            borderRadius: 14,
            border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
            background: C.paper,
            color: C.ink,
            font: `400 15px/1.45 ${FONT}`,
          }}
        />
        <Button primary type="submit" disabled={busy || !text.trim() || over}>
          {busy ? "Posting…" : "Post"}
        </Button>
      </div>
      {max - length <= 80 ? (
        <p aria-live="polite" style={{ ...small, marginTop: 6, color: over ? C.warn : C.muted, fontVariantNumeric: "tabular-nums" }}>
          {length} of {max} characters
        </p>
      ) : null}
      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </form>
  );
}

export default function ChannelPage({ me, back, postId }: { me: Me; back: ReactNode; postId?: ChatPost["id"] }) {
  const now = useNow(60_000);
  // Each author's mark: here while present, away otherwise (src/app/ui/status.ts). Visitors post nothing, so carry none.
  const world = useStatusWorld();
  const markNow = useNow(5000);
  const present = presentNames(world.presence, markNow);
  const citizenNames = new Set((world.citizens ?? []).map((c) => c.name));
  const [posts, setPosts] = useState<ChatPost[] | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLLIElement>(null);
  const opened = useRef(false);
  const [readError, setReadError] = useState<string | null>(null);
  /** Whether the reader is at the newest post; scrolling up lets go. */
  const stuck = useRef(true);
  const sovereign = me?.role === "sovereign";

  useEffect(() => {
    if (!postId) return watchChat("general", setPosts);
    const conn = connect();
    if (!conn) return;
    return conn.client.onUpdate(api.chat.list, { channel: "general", focus: postId }, setPosts,
      (e) => setReadError(plainError(e)));
  }, [postId]);

  useLayoutEffect(() => {
    const el = list.current;
    if (postId && target.current && !opened.current) {
      opened.current = true;
      stuck.current = false;
      target.current.scrollIntoView({ block: "center" });
      if (me && posts?.some((p) => p.id === postId && p.takenDown === null)) {
        const conn = connect();
        if (conn) void conn.ready.then(() => conn.client.mutation(api.chat.readMention, { event: postId }))
          .catch((e) => setReadError(plainError(e)));
      }
      return;
    }
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [posts, postId, me]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div style={{ padding: "22px 28px 0", flex: "none" }}>
        {back}
        <PageHead kicker="Channel · public · permanent" title="#general" />
        <Panel role="note" style={{ fontSize: 13.5, color: C.ink, marginBottom: 4 }}>
          Anyone can read this, visitors included, and it stays in the world&apos;s record for good. Posts can&apos;t be deleted, only taken down with a public note.
          {" "}An @name is public. Under Petition 17, only the named citizen sees their mention notice in Notifications.
        </Panel>
        {readError ? <ErrorLine>Could not open or mark this mention as read: {readError}</ErrorLine> : null}
      </div>

      <div
        ref={list}
        className="drawer-scroll"
        aria-label="Posts in #general"
        role="log"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        style={{ flex: "1 1 auto", minHeight: 0, padding: "14px 28px 12px" }}
      >
        {posts === undefined ? null : posts.length === 0 ? (
          <Empty>Nobody has posted yet.</Empty>
        ) : (
          <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {posts.map((p) => (
              <li key={p.id} ref={p.id === postId ? target : undefined} style={{ margin: "0 0 14px", background: p.id === postId ? C.wash : undefined }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
                  <span style={{ font: `700 14px/1.4 ${FONT}`, color: C.ink }}>
                    {p.by}
                    {citizenNames.has(p.by) ? (
                      <>
                        {" "}
                        <StatusMark kind={present.has(p.by) ? "here" : "away"} />
                      </>
                    ) : null}
                  </span>
                  <span style={{ font: `500 12.5px/1.4 ${FONT}`, color: C.muted }}>{whenPosted(p.at, now)}</span>
                  {sovereign ? <TakedownControl target={p.id} down={p.takenDown !== null} what="post" /> : null}
                </div>
                {p.takenDown !== null ? (
                  <NoticeLine notice={{ reason: p.takenDown, at: p.downAt ?? 0, by: p.downBy ?? "steward" }} now={now} />
                ) : (
                  <p style={{ margin: "2px 0 0", font: `400 15px/1.55 ${FONT}`, color: C.ink, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{p.text}</p>
                )}
                {p.id === postId && posts.length > LAW.civil.speech.postsShown ? <p style={small}>Recent posts follow below.</p> : null}
              </li>
            ))}
          </ol>
        )}
      </div>

      <div style={{ flex: "none", padding: "12px 28px 18px", borderTop: `1px solid ${C.rule}`, background: C.paper }}>
        {me ? (
          <Composer />
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <p style={{ ...small, flex: "1 1 200px", color: C.ink }}>Citizens post; visitors read.</p>
            <JoinButtons />
          </div>
        )}
      </div>
    </div>
  );
}
