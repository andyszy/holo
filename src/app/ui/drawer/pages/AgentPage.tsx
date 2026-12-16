"use client";

import { useEffect, useId, useRef, useState } from "react";

import { type BuiltinAgentState, closeBuiltinAgent, sendToBuiltinAgent, startBuiltinAgent, watchBuiltinAgent } from "@/net";
import { FONT, plainError } from "../../kit";
import { StatusMark } from "../../StatusMark";
import { Button, C, ErrorLine, PageHead, TextButton, body, mono, small, tabular } from "../parts";
import { type CitizenState, type Line, type Session, activity, amount, deliveryNote, exactAmount, meter } from "./agentWords";

const MAX_CHARACTERS = 4000;

function ChatLine({ line }: { line: Line }) {
  switch (line.role) {
    case "person":
      return (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", margin: "14px 0 8px" }}>
          {line.sentForYou ? <p style={{ ...small, marginBottom: 3, fontWeight: 600 }}>Sent for you</p> : null}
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
            }}
          >
            {line.text}
          </p>
          {deliveryNote(line.delivery) ? <p style={{ ...small, marginTop: 3 }}>{deliveryNote(line.delivery)}</p> : null}
        </div>
      );
    case "agent":
      return (
        <>
          <p style={{ ...small, marginBottom: 3, fontWeight: 600 }}>Astra</p>
          <p style={{ ...(line.final ? body : small), whiteSpace: "pre-wrap" }}>{line.text}</p>
        </>
      );
    case "work":
      return (
        <details className="agent-command" style={small}>
          <summary
            className="drawer-btn"
            style={{
              display: "inline-flex", alignItems: "center", gap: 6, minHeight: 30, padding: "0 12px", borderRadius: 999,
              border: `1px solid color-mix(in srgb, ${C.ink} 34%, transparent)`, color: C.ink, font: `600 13px/1 ${FONT}`, cursor: "pointer",
            }}
          >
            <span className="agent-caret" aria-hidden="true">›</span>
            Ran a command
          </summary>
          <pre style={{ ...mono, margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{line.text}</pre>
        </details>
      );
    case "notice":
      return <p style={{ ...small, textAlign: "center" }}>{line.text}</p>;
  }
}

export function AgentLines({ lines }: Pick<CitizenState, "lines">) {
  if (!lines.length) return null;
  return (
    <ol aria-label="Your conversation with Astra" aria-live="polite" style={{ listStyle: "none", margin: 0, padding: 0, overflowWrap: "anywhere" }}>
      {lines.map((line, i) => (
        <li key={`${line.at}:${i}`} style={{ marginBottom: 12 }}>
          <ChatLine line={line} />
        </li>
      ))}
    </ol>
  );
}

export function AgentActivity({ status, working }: Pick<Session, "status" | "working">) {
  const progress = activity(status, working);
  return progress ? (
    <p role="status" style={{ ...small, marginBottom: 8 }}>
      <span aria-hidden><StatusMark kind="working" /></span> {progress}
    </p>
  ) : null;
}

function Composer({ session }: { session: Session }) {
  const id = useId();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = ending ? "closing" : session.status;
  const disabled = status !== "open";
  const message = text.trim();
  const length = [...message].length;
  const over = length > MAX_CHARACTERS;
  // One message at a time: the next waits here, in the field, until the agent answers the last.
  const canSend = !disabled && !sending && !session.busy && !!message && !over;

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      await sendToBuiltinAgent(session.id, message);
      setText("");
    } catch (err) {
      setError(plainError(err));
    } finally {
      setSending(false);
    }
  }

  async function endSession() {
    setEnding(true);
    setError(null);
    try {
      await closeBuiltinAgent(session.id);
      // Close schedules the work. Stay disabled until the query reports it ended.
    } catch (err) {
      setEnding(false);
      setError(plainError(err));
    }
  }

  return (
    <>
      <AgentActivity status={status} working={session.working} />
      <p style={{ ...small, ...tabular }}>{meter(session)}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        style={{ marginTop: 14 }}
      >
        <label htmlFor={id} style={{ ...small, display: "block", marginBottom: 6, color: C.ink, fontWeight: 600 }}>
          Write to Astra
        </label>
        <textarea
          id={id}
          className="drawer-field"
          rows={3}
          value={text}
          disabled={disabled}
          readOnly={sending}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          style={{
            display: "block",
            width: "100%",
            boxSizing: "border-box",
            resize: "vertical",
            padding: "10px 12px",
            borderRadius: 12,
            border: `1px solid color-mix(in srgb, ${C.ink} 26%, transparent)`,
            background: C.paper,
            color: C.ink,
            font: `400 15px/1.5 ${FONT}`,
          }}
        />
        <p aria-live="polite" style={{ ...small, ...tabular, marginTop: 6, color: over ? C.warn : C.muted }}>
          {length} of {MAX_CHARACTERS} characters
          {session.busy && !sending ? " · You can send when the agent answers." : ""}
        </p>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
          <Button primary type="submit" disabled={!canSend}>{sending ? "Sending…" : "Send"}</Button>
          {/* End stays within reach while a message is sending: the server withholds any retry once the session stops. */}
          <TextButton disabled={disabled} onClick={() => void endSession()}>End session</TextButton>
        </div>
        {error ? <ErrorLine>{error}</ErrorLine> : null}
      </form>
    </>
  );
}

function Talk({ state }: { state: CitizenState }) {
  const { session, lines } = state;
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const last = lines.at(-1);

  useEffect(() => {
    if (lines.length || error) end.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length, last?.at, session?.status, error]);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      await startBuiltinAgent();
    } catch (err) {
      setError(plainError(err));
    } finally {
      setStarting(false);
    }
  }

  return (
    <>
      <AgentLines lines={lines} />
      {session && session.status !== "closed" ? (
        <Composer key={session.id} session={session} />
      ) : (
        <>
          <p style={body}>
            Holo&apos;s own agent builds with you, using your key and your building balance. What its work uses is charged from your balance every few seconds as it
            goes, and checks of its plans are charged as for any agent. It starts when your balance holds at least {amount(state.floorMicros)} and stops if it falls below that.
            A session runs three hours at most and stops after 20 idle minutes, and a plan it left waiting for balance is dropped when it ends.
            You can start it ten times in 24 hours, counting starts that failed, and it works on one message at a time. OpenAI is also
            told to stop it once its work has cost 95 percent of what your balance held at the start, before the surcharge.
          </p>
          <p style={{ ...body, ...tabular }}>Balance now: {exactAmount(state.balanceMicros)}</p>
          <Button primary disabled={starting} onClick={() => void start()}>{starting ? "Starting…" : "Start"}</Button>
          {error ? <ErrorLine>{error}</ErrorLine> : null}
        </>
      )}
      <div ref={end} />
    </>
  );
}

export default function AgentPage() {
  const [state, setState] = useState<BuiltinAgentState | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => watchBuiltinAgent((next) => {
    setFailed(false);
    setState(next);
  }, () => setFailed(true)), []);
  if (failed) {
    return (
      <>
        <PageHead kicker="Build" title="Built-in agent" />
        <ErrorLine>This page could not load. Try again in a moment.</ErrorLine>
      </>
    );
  }
  if (!state) return null;
  if (!state.enabled) {
    // Reached only from a drawer that was open when the switch went off.
    return (
      <>
        <PageHead kicker="Build" title="Built-in agent" />
        <p style={body}>The built-in agent is switched off.</p>
      </>
    );
  }
  return (
    <>
      <PageHead kicker="Build" title="Built-in agent" />
      {state.citizen ? <Talk state={state} /> : <p style={body}>The built-in agent is for citizens.</p>}
    </>
  );
}
