"use client";

import { type CSSProperties, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { closeBuiltinAgent, sendToBuiltinAgent, startBuiltinAgent, watchBuiltinAgent } from "@/net";
import { StatusMark } from "../StatusMark";
import { AgentActivity, AgentLines } from "../drawer/pages/AgentPage";
import { type CitizenState, type Session, meter } from "../drawer/pages/agentWords";
import { themeVars } from "../drawer/parts";
import { DARK, FONT, plainError, unfocus } from "../kit";
import { type BuildMode, buildBoxRules } from "./buildBoxRules";
import { BalanceIcon, OwnAgentIcon, SendIcon } from "./icons";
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
      style={{ ...panel, ...themeVars(DARK), display: "flex", flexDirection: "column", maxHeight: "45dvh", minHeight: 48, padding: "8px 14px", borderRadius: 18 }}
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

/** The switch beside the bar: build with Astra from the balance, or with your own coding agent. */
function ModeSwitch({ mode, compact, blocked, onPick }: { mode: BuildMode; compact: boolean; blocked: string | null; onPick(mode: BuildMode): void }) {
  const choices: { mode: BuildMode; label: string; full: string; icon: React.ReactNode }[] = [
    { mode: "astra", label: "Astra", full: blocked ?? "Astra builds it, from your balance", icon: <BalanceIcon /> },
    { mode: "own", label: "Own agent", full: "Your own coding agent builds it", icon: <OwnAgentIcon /> },
  ];
  return (
    <div role="radiogroup" aria-label="Who builds it" className="glass build-switch" data-glass="">
      {choices.map((c) => (
        <button
          key={c.mode}
          type="button"
          role="radio"
          aria-checked={mode === c.mode}
          aria-label={c.full}
          title={c.full}
          style={compact ? { padding: "0 9px" } : undefined}
          onClick={(e) => {
            unfocus(e);
            onPick(c.mode);
          }}
        >
          {c.icon}
          {!compact && c.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The build box, for a citizen: a glass bar in the bottom row beside the balance, a send arrow inside it, and
 * (with the built-in agent on) a switch between Astra and the citizen's own agent. Astra's conversation floats
 * above it. A visitor gets a plain button instead (HoloView).
 */
export default function BuildBox({ builtinAgent, phone, visible, width, fieldRef, onEscape, onDrawer, onOwn }: {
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
  /** Its own handle on the field, to size it; the page keeps `fieldRef` to focus it. */
  const ownRef = useRef<HTMLTextAreaElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState<Session["id"] | null>(null);
  const [dismissed, setDismissed] = useState<Session["id"] | null>(null);
  const [wanted, setWanted] = useState<BuildMode | null>(null);
  const [state, setState] = useState<CitizenState | "failed" | null>(null);
  const watch = visible && builtinAgent;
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
  const choice = buildBoxRules(true, builtinAgent && state !== "failed", account && { ...account, session: current ?? null }, wanted);
  const message = text.trim();
  const waiting = choice.waiting || sending;
  const problem = error ?? (state === "failed" ? "Astra could not load. Try again in a moment." : null);

  useLayoutEffect(() => {
    if (visible && phone) fieldRef.current?.focus({ preventScroll: true });
  }, [visible, phone, fieldRef]);
  useLayoutEffect(() => {
    const el = ownRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(32, el.scrollHeight)}px`;
  }, [text, width, visible, choice.placeholder]);

  if (!visible) return null;

  async function submit() {
    if (choice.action === "own") return onOwn(text);
    if (waiting) return;
    if (!message) return fieldRef.current?.focus({ preventScroll: true });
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

  const sendLabel = choice.action === "own" ? "Make the line for your agent" : waiting ? "Astra is working" : "Build";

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
      {problem && (
        <p role="alert" style={{ ...caption, margin: "0 4px", font: `600 13.5px/1.3 ${FONT}`, textWrap: "balance" }}>
          {problem}
        </p>
      )}
      <div style={{ flex: "none", display: "flex", alignItems: "flex-end", gap: 8 }}>
        <div
          role="group"
          aria-label="Build"
          className="glass build-bar"
          data-glass=""
          onMouseDown={(e) => {
            // A click on the bar's glass, not its arrow, puts the cursor in the field.
            if (e.target === e.currentTarget) {
              e.preventDefault();
              fieldRef.current?.focus({ preventScroll: true });
            }
          }}
        >
          <textarea
            ref={(el) => {
              ownRef.current = el;
              fieldRef.current = el;
            }}
            rows={1}
            className="build-field"
            aria-label={choice.placeholder}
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
            className="build-send"
            aria-label={sendLabel}
            title={sendLabel}
            data-empty={choice.action !== "own" && !message && !waiting ? "" : undefined}
            data-busy={waiting && choice.action !== "own" ? "" : undefined}
            onClick={() => void submit()}
          >
            {waiting && choice.action !== "own" ? <StatusMark kind="working" /> : <SendIcon />}
          </button>
        </div>
        {choice.toggle && (
          <ModeSwitch
            mode={choice.mode}
            compact={phone || width < 520}
            blocked={choice.astraBlocked}
            onPick={(mode) => {
              if (mode === "astra" && choice.astraBlocked) return onDrawer({ kind: "billing" });
              setWanted(mode);
              fieldRef.current?.focus({ preventScroll: true });
            }}
          />
        )}
      </div>
    </>
  );
}
