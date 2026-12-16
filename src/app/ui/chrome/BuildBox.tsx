"use client";

import Link from "next/link";
import { type CSSProperties, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { closeBuiltinAgent, sendToBuiltinAgent, startBuiltinAgent, watchBuiltinAgent } from "@/net";
import { AgentActivity, AgentLines } from "../drawer/pages/AgentPage";
import { type CitizenState, type Session, meter } from "../drawer/pages/agentWords";
import { themeVars } from "../drawer/parts";
import { DARK, FONT, plainError, unfocus } from "../kit";
import { buildBoxRules } from "./buildBoxRules";
import { caption, dim, panel } from "./style";

const textButton: CSSProperties = {
  padding: 0, border: 0, background: "none", color: "inherit", font: "inherit", textShadow: "inherit",
  textDecoration: "underline", textUnderlineOffset: 3, whiteSpace: "nowrap", cursor: "pointer",
};

function Conversation({ session, lines, onDismiss, onEnd }: {
  session: Session;
  lines: CitizenState["lines"];
  onDismiss(): void;
  onEnd(): void;
}) {
  const [hidden, setHidden] = useState(false);
  const closed = session.status === "closed";
  // Even a folded conversation opens for its end notice.
  const expanded = closed || !hidden;
  const list = useRef<HTMLDivElement>(null);
  const last = lines.at(-1);
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [expanded, lines.length, last?.at, session.status, session.working]);

  return (
    <section
      aria-label="Astra"
      style={{ ...panel, ...themeVars(DARK), display: "flex", flexDirection: "column", maxHeight: "45dvh", minHeight: 48, padding: "8px 14px" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 30, flex: "none", fontWeight: 600 }}>
        Astra
        <span style={{ ...dim, flex: 1, fontWeight: 400, fontSize: 13, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>{meter(session)}</span>
        <button
          type="button"
          style={textButton}
          aria-expanded={closed ? undefined : expanded}
          onClick={(e) => {
            unfocus(e);
            if (closed) onDismiss();
            else setHidden(!hidden);
          }}
        >
          {expanded ? "Hide" : "Show"}
        </button>
        {!closed && (
          <button type="button" style={textButton} disabled={session.status !== "open"} onClick={onEnd}>End</button>
        )}
      </div>
      {expanded && (
        <div ref={list} className="drawer-scroll" tabIndex={0}>
          <AgentLines lines={lines} />
          <AgentActivity status={session.status} working={session.working} />
        </div>
      )}
    </section>
  );
}

export default function BuildBox({ citizen, builtinAgent, phone, visible, width, fieldRef, onEscape, onDrawer, onOwn }: {
  citizen: boolean;
  builtinAgent: boolean;
  phone: boolean;
  visible: boolean;
  width: number;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  onEscape(): void;
  onDrawer(page: { kind: "agent" | "billing" }): void;
  onOwn(idea: string): void;
}) {
  const [text, setText] = useState("");
  /** Its own handle on the field, to size it; the page keeps `field` to focus it. */
  const ownRef = useRef<HTMLTextAreaElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState<Session["id"] | null>(null);
  const [dismissed, setDismissed] = useState<Session["id"] | null>(null);
  const [state, setState] = useState<CitizenState | "failed" | null>(null);
  const noteId = useId();
  const watch = visible && citizen && builtinAgent;
  useEffect(() => {
    if (!watch) return;
    const stop = watchBuiltinAgent(
      (next) => setState(next.enabled && next.citizen ? next : "failed"),
      () => setState("failed"),
    );
    return () => {
      stop();
      setState(null);
    };
  }, [watch]);

  const account = watch && state !== "failed" ? state : null;
  const session = account?.session;
  const current = session?.status === "open" && ending === session.id ? { ...session, status: "closing" as const } : session;
  const choice = buildBoxRules(citizen, builtinAgent, account && { ...account, session: current ?? null });
  const message = text.trim();
  const disabled = choice.disabled || sending || (choice.action !== "own" && !message);
  const problem = error ?? (state === "failed" ? "Astra could not load. Try again in a moment." : null);
  const button = sending && !choice.disabled ? "Working…" : choice.button;

  useLayoutEffect(() => {
    if (visible && phone) fieldRef.current?.focus({ preventScroll: true });
  }, [visible, phone, fieldRef]);
  useLayoutEffect(() => {
    const el = ownRef.current;
    if (!el) return;
    el.style.height = "auto";
    if (text) el.style.height = `${el.scrollHeight + 2}px`;
  }, [text, width, visible, button]);

  if (!visible) return null;

  async function submit() {
    if (disabled) return;
    if (choice.action === "own") return onOwn(text);
    setSending(true);
    setError(null);
    try {
      if (choice.action === "start") {
        await startBuiltinAgent(message);
      } else if (session) {
        await sendToBuiltinAgent(session.id, message);
      } else {
        setError("The session has ended.");
        return;
      }
      setText((draft) => draft === text ? "" : draft);
    } catch (err) {
      setError(plainError(err));
    } finally {
      setSending(false);
    }
  }

  async function endSession() {
    if (!session) return;
    setEnding(session.id);
    setError(null);
    try {
      await closeBuiltinAgent(session.id);
    } catch (err) {
      setEnding(null);
      setError(plainError(err));
    }
  }

  return (
    <>
      {account && current && current.id !== dismissed && (
        <Conversation
          key={current.id}
          session={current}
          lines={account.lines}
          onDismiss={() => setDismissed(current.id)}
          onEnd={() => void endSession()}
        />
      )}
      <div style={{ flex: "none" }}>
        <div role="group" aria-label="Build" style={{ ...panel, display: "flex", alignItems: "flex-end", gap: 8, padding: 8 }}>
          <textarea
            ref={(el) => {
              ownRef.current = el;
              fieldRef.current = el;
            }}
            rows={1}
            className="chrome-field card-field"
            aria-label={choice.placeholder}
            aria-describedby={noteId}
            placeholder={choice.placeholder}
            enterKeyHint="send"
            value={text}
            onChange={(e) => {
              setText(e.currentTarget.value);
              setError(null);
              if (session?.status === "closed") setDismissed(session.id);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) void submit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.blur();
                onEscape();
              }
            }}
          />
          <button
            type="button"
            className="card-btn card-btn-solid"
            disabled={disabled}
            onClick={() => {
              fieldRef.current?.focus({ preventScroll: true });
              void submit();
            }}
          >
            {button}
          </button>
        </div>
        <div style={{ ...caption, display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 10px", margin: "6px 4px 0", font: `500 12px/1.5 ${FONT}` }}>
          <span id={noteId} role="status" style={{ flex: "1 1 150px", overflowWrap: "anywhere" }}>
            {problem ?? choice.note}{" "}
            {!problem && choice.link && (choice.link === "Become a citizen" ? (
              <><Link style={textButton} href="/claim">{choice.link}</Link> to keep it.</>
            ) : (
              <button type="button" style={textButton} onClick={() => onDrawer({ kind: choice.link === "Add balance" ? "billing" : "agent" })}>
                {choice.link}
              </button>
            ))}
          </span>
          {choice.showOwn && <button type="button" style={{ ...textButton, marginLeft: "auto" }} onClick={() => onOwn(text)}>Use your own agent</button>}
        </div>
      </div>
    </>
  );
}
