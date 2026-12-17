"use client";

/**
 * The steward (LAWS/civil/steward.md): who it is, whether it is in office,
 * and, for a citizen, their own private conversation with it. When an answer
 * carries a draft petition, "Use this as my petition" opens the docket's form
 * with it filled in; the citizen files it themselves.
 */
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { type Conversation, type ConversationTurn, type Me, sendToSteward, startNewConversation, watchConversation, watchEarlierConversation, watchOffice } from "@/net";
import { FONT, plainError, shortDate, whenPosted } from "../../kit";
import Citations from "../Citations";
import type { DrawerPage } from "../Drawer";
import { Button, C, ErrorLine, PageHead, Panel, Section, TextButton, body, JoinButtons, small } from "../parts";
import { useNow } from "../useNow";

/** Below this many messages left today, the page says how many. */
const FEW_LEFT = 5;

function CitizenBubble({ text }: { text: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", margin: "14px 0 8px" }}>
      <p
        style={{
          margin: 0,
          maxWidth: "85%",
          padding: "9px 12px",
          borderRadius: "14px 14px 4px 14px",
          background: C.wash,
          color: C.ink,
          font: `400 15px/1.5 ${FONT}`,
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {text}
      </p>
    </div>
  );
}

function StewardTurn({ turn, onNavigate, now }: { turn: ConversationTurn; onNavigate(page: DrawerPage): void; now: number }) {
  return (
    <div style={{ margin: "0 0 6px" }}>
      <p style={{ ...small, margin: "0 0 3px", fontWeight: 600 }}>The steward · {whenPosted(turn.at, now)}</p>
      <p style={{ ...body, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{turn.reply}</p>
      {turn.draftPetition ? (
        <Panel style={{ margin: "0 0 10px" }}>
          <p style={{ ...small, margin: "0 0 6px", fontWeight: 600 }}>A petition you could file</p>
          <p style={{ margin: "0 0 10px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{turn.draftPetition}</p>
          <Button onClick={() => onNavigate({ kind: "docket", draft: turn.draftPetition! })}>Use this as my petition</Button>
        </Panel>
      ) : null}
      <Citations charterClauses={turn.charterClauses} lawFiles={turn.lawFiles} onNavigate={onNavigate} />
    </div>
  );
}

function Turns({ turns, onNavigate }: { turns: ConversationTurn[]; onNavigate(page: DrawerPage): void }) {
  const now = useNow(60_000);
  return (
    <ol aria-label="Your conversation with the steward" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {turns.map((t) => (
        <li key={t.at}>
          <CitizenBubble text={t.message} />
          <StewardTurn turn={t} onNavigate={onNavigate} now={now} />
        </li>
      ))}
    </ol>
  );
}

function Composer({ conversation, sending, setSending }: { conversation: Conversation; sending: string | null; setSending(message: string | null): void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const max = conversation.maxCharacters;
  const length = [...text.trim()].length;
  const over = length > max;
  const spent = conversation.leftToday === 0;

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const message = text.trim();
    if (sending || !message || over || spent) return;
    setSending(message);
    setError(null);
    setText("");
    try {
      await sendToSteward(message);
    } catch (err) {
      setText(message);
      setError(plainError(err));
    } finally {
      setSending(null);
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send();
  }

  return (
    <>
      <form onSubmit={(e) => void send(e)}>
        <label htmlFor={id} style={{ ...small, display: "block", margin: "0 0 6px", color: C.ink, fontWeight: 600 }}>
          Ask the steward
        </label>
        <textarea
          id={id}
          className="drawer-field"
          rows={2}
          value={text}
          disabled={spent}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          style={{
            display: "block",
            width: "100%",
            boxSizing: "border-box",
            resize: "vertical",
            maxHeight: "20dvh",
            padding: "10px 12px",
            borderRadius: 12,
            border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
            background: C.paper,
            color: C.ink,
            font: `400 15px/1.5 ${FONT}`,
          }}
        />
        <p aria-live="polite" style={{ ...small, marginTop: 6, color: over ? C.warn : C.muted, fontVariantNumeric: "tabular-nums" }}>
          {length} of {max} characters
          {conversation.leftToday <= FEW_LEFT
            ? spent
              ? ` · You've sent today's ${conversation.perDay} messages`
              : ` · ${conversation.leftToday} ${conversation.leftToday === 1 ? "message" : "messages"} left today`
            : ""}
        </p>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
          <Button primary type="submit" disabled={!!sending || !text.trim() || over || spent}>
            {sending ? "Sending…" : "Send"}
          </Button>
          {conversation.turns.length > 0 && !sending ? <TextButton onClick={() => void startNewConversation()}>Start a new conversation</TextButton> : null}
        </div>
        {error ? <ErrorLine>{error}</ErrorLine> : null}
      </form>
    </>
  );
}

function EarlierTurns({ id, onNavigate }: { id: string; onNavigate(page: DrawerPage): void }) {
  const [turns, setTurns] = useState<ConversationTurn[] | null>(null);
  useEffect(() => watchEarlierConversation(id, (c) => setTurns(c?.turns ?? [])), [id]);
  return turns ? <Turns turns={turns} onNavigate={onNavigate} /> : null;
}

function Earlier({ past, onNavigate }: { past: Conversation["past"]; onNavigate(page: DrawerPage): void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (past.length === 0) return null;
  return (
    <>
      <Section>Earlier conversations</Section>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {past.map((c) => (
          <li key={c.id} style={{ borderTop: `1px solid ${C.rule}`, padding: "8px 0" }}>
            <button
              type="button"
              className="drawer-row"
              aria-expanded={open === c.id}
              onClick={() => setOpen(open === c.id ? null : c.id)}
              style={{ display: "block", width: "100%", padding: "2px 0", border: 0, background: "none", textAlign: "left", cursor: "pointer", color: C.ink }}
            >
              <span style={{ display: "block", font: `600 13px/1.4 ${FONT}`, color: C.muted }}>{shortDate(c.startedAt)}</span>
              <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", font: `400 14.5px/1.5 ${FONT}` }}>{c.firstMessage}</span>
            </button>
            {open === c.id ? <EarlierTurns key={c.id} id={c.id} onNavigate={onNavigate} /> : null}
          </li>
        ))}
      </ul>
    </>
  );
}

function Talk({ onNavigate, intro }: { onNavigate(page: DrawerPage): void; intro: ReactNode }) {
  const [conversation, setConversation] = useState<Conversation | null | undefined>(undefined);
  const [sending, setSending] = useState<string | null>(null);
  useEffect(() => watchConversation(setConversation), []);
  const list = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const previousTop = useRef(0);
  const previousCount = useRef(0);
  useLayoutEffect(() => {
    const count = conversation?.turns.length ?? 0;
    if (count < previousCount.current) stuck.current = true;
    previousCount.current = count;
    const el = list.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [conversation, sending]);
  if (!conversation) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0 }}>
      <div
        ref={list}
        className="drawer-scroll"
        role="log"
        aria-label="Your conversation with the steward"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) stuck.current = true;
          else if (el.scrollTop < previousTop.current - 1) stuck.current = false;
          previousTop.current = el.scrollTop;
        }}
        style={{ flex: "1 1 auto", minHeight: 0, padding: "0 28px 12px" }}
      >
        {intro}
        <Earlier past={conversation.past} onNavigate={onNavigate} />
        <Section>Your conversation</Section>
        <p style={{ ...small, margin: "0 0 4px" }}>Only you and the steward can read this conversation.</p>
        <Turns turns={conversation.turns} onNavigate={onNavigate} />
        {sending ? (
          <>
            <CitizenBubble text={sending} />
            <p role="status" style={{ ...small, margin: "0 0 12px" }}>The steward is writing…</p>
          </>
        ) : null}
      </div>
      <div style={{ flex: "none", maxHeight: "70%", overflowY: "auto", padding: "12px 28px 18px", borderTop: `1px solid ${C.rule}`, background: C.paper }}>
        <Composer conversation={conversation} sending={sending} setSending={setSending} />
      </div>
    </div>
  );
}

export default function StewardPage({ me, onNavigate, back }: { me: Me; onNavigate(page: DrawerPage): void; back: ReactNode }) {
  const [inOffice, setInOffice] = useState<boolean | null>(null);
  useEffect(() => watchOffice(setInOffice), []);
  const intro = (
    <>
      <p style={body}>
        The steward is an AI model the sovereign chose to rule on petitions, by the charter and the laws. It also talks with citizens in private about what a law says,
        what a change would cost, and how to put a petition into words.
      </p>
      {inOffice ? <p style={{ ...small, margin: "0 0 6px", color: C.ink }}>In office. It rules on each petition soon after it is filed.</p> : null}
    </>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div style={{ flex: "none", padding: "22px 28px 0" }}>
        {back}
        <PageHead kicker="Steward" title={inOffice === false ? "The steward takes office later" : "The steward"} />
      </div>
      {me && inOffice ? (
        <Talk onNavigate={onNavigate} intro={intro} />
      ) : (
        <div className="drawer-scroll" style={{ flex: "1 1 auto", minHeight: 0, padding: "0 28px 32px" }}>
          {intro}
          {inOffice === false ? (
            <>
              <p style={body}>Petitions filed now wait on the docket, in the order they were filed, until the steward takes office.</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 18 }}>
                <Button primary onClick={() => onNavigate({ kind: "laws" })}>Open the Code of Laws</Button>
                <Button onClick={() => onNavigate({ kind: "docket" })}>Open the docket</Button>
              </div>
            </>
          ) : null}
          {!me ? (
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 16 }}>
              <p style={{ ...small, flex: "1 1 200px", color: C.ink }}>The steward talks with citizens. As a visitor you can read the docket and the laws.</p>
              <JoinButtons />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
