"use client";

import Link from "next/link";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { postChat } from "@/net";
import { chipAction } from "../drawer/pages/agentWords";
import { plainError, unfocus } from "../kit";
import { caption, panel } from "./style";

const VISITOR_NOTE = (
  <>
    Citizens post; visitors read.{" "}
    <Link href="/claim" style={{ color: "inherit" }}>Become a citizen</Link>
  </>
);

/**
 * The composer bar: where a message goes (the chips) and what it says. Only
 * #general takes posts here. The other chips open their conversations in
 * the drawer when available. A solid card like
 * the Build dialog, with card buttons and a field; its note above is plain
 * words over the world.
 */
export default function Composer({
  citizen,
  builtinAgent,
  style,
  measure,
  onPosted,
  onSteward,
  onBuiltinAgent,
  onClose,
}: {
  citizen: boolean;
  /** Whether the server says the built-in agent is on (whoAmI); false until it answers. */
  builtinAgent: boolean;
  /** Where the bar stands; the page works it out around the drawer and the buttons. */
  style: CSSProperties;
  measure(el: HTMLElement | null): void;
  onPosted(): void;
  /** Opens the steward's page, which says whether it is in office. */
  onSteward(): void;
  onBuiltinAgent(): void;
  onClose(): void;
}) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus();
  }, []);

  async function send() {
    const message = text.trim();
    if (!citizen || sending || message === "") return;
    setSending(true);
    setNote(null);
    try {
      await postChat("general", message);
      setText("");
      onPosted();
    } catch (e) {
      setNote(plainError(e));
    } finally {
      setSending(false);
      // After the drawer has opened (it takes the focus when it mounts), so the next message can be typed straight away.
      window.requestAnimationFrame(() => field.current?.focus());
    }
  }

  const shown = citizen ? note : VISITOR_NOTE;

  return (
    <div ref={measure} style={{ ...style, width: "min(520px, calc(100vw - 32px))" }} className="chrome-move">
      {shown && (
        <div role="status" className="chrome-in" style={{ ...caption, position: "absolute", left: "50%", bottom: "calc(100% + 10px)", transform: "translateX(-50%)", maxWidth: "100%", textAlign: "center", textWrap: "balance", boxSizing: "border-box", width: "max-content" }}>
          {shown}
        </div>
      )}
      <div role="group" aria-label="Write a message" style={{ ...panel, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, padding: 8 }}>
        <button
          type="button"
          className="card-btn"
          onClick={(e) => {
            unfocus(e);
            onSteward();
          }}
        >
          Steward
        </button>
        <button
          type="button"
          className="card-btn"
          aria-pressed="true"
          onClick={(e) => {
            unfocus(e);
            if (citizen) setNote(null);
            field.current?.focus();
          }}
        >
          #general
        </button>
        <button
          type="button"
          className="card-btn"
          onClick={(e) => {
            unfocus(e);
            const action = chipAction(builtinAgent);
            if (action === "open") {
              setNote(null);
              onBuiltinAgent();
            } else {
              setNote(action);
            }
          }}
        >
          Built-in agent
        </button>
        <input
          ref={field}
          className="chrome-field card-field"
          type="text"
          aria-label="Write to #general"
          placeholder="Write to #general…"
          enterKeyHint="send"
          autoComplete="off"
          disabled={!citizen}
          value={text}
          onChange={(e) => {
            setText(e.currentTarget.value);
            if (note) setNote(null);
          }}
          onKeyDown={(e) => {
            // Handled here, so the page's own Enter and Esc never see these presses.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              void send();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
      </div>
    </div>
  );
}
