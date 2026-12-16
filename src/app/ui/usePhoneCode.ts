"use client";

/**
 * The two phone steps shared by /claim and the account page: type a number
 * and have a code texted, then type the code back for a one-time proof. The
 * number, the code and the proof live only in this component's state.
 */
import { useState } from "react";

import { checkCode, type PhonePurpose, textCode } from "@/net";

export const PHONE_MESSAGES: Record<string, string> = {
  NO_TEXTS: "This copy of Holo can't send texts yet.",
  CLOSED: "Joining without an invite is closed.",
  BAD_NUMBER: "That doesn't look like a phone number we can text. Include the country code if it's outside the US.",
  SLOW_DOWN: "Too many tries just now. Wait a while, then try again.",
  TEXT_FAILED: "The text didn't go through. Try again in a minute.",
  WRONG_CODE: "That code isn't right. Check the text and try again.",
  CODE_EXPIRED: "That code has run out. Text yourself a new one.",
  PHONE_UNPROVEN: "That code has run out. Text yourself a new one.",
  NUMBER_TAKEN: "That number already signs in another citizen.",
  UNKNOWN_NUMBER: "No citizen signs in with that number.",
  NOT_A_CITIZEN: "Sign in first.",
  INVALID_CODE: "That invite code doesn't open anything. Start again with the code you were sent.",
  CODE_USED: "That invite has already been used.",
  CODE_EXPIRED_INVITE: "That invite has run out. Ask the citizen who sent it for a new one.",
  CODE_CANCELLED: "That invite was cancelled. Ask the citizen who sent it for a new one.",
  NO_SERVER: "This copy of Holo isn't connected to a server.",
};

export function phoneMessage(code: string): string {
  return PHONE_MESSAGES[code] ?? "Something went wrong. Try again in a moment.";
}

export function usePhoneCode(purpose: PhonePurpose, invite?: string) {
  const [step, setStep] = useState<"number" | "code">("number");
  const [number, setNumber] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // When texting a code to join, a code that ran out is the invite.
  const sendError = (code: string) => (purpose === "join" && code === "CODE_EXPIRED" ? "CODE_EXPIRED_INVITE" : code);

  async function busy<T>(work: () => Promise<T>): Promise<T | null> {
    setPending(true);
    setError(null);
    setNote(null);
    try {
      return await work();
    } catch {
      setError(phoneMessage("FAILED"));
      return null;
    } finally {
      setPending(false);
    }
  }

  /** Text a code to the typed number; on success, move to the code step. */
  async function send(): Promise<void> {
    await busy(async () => {
      const result = await textCode(number, purpose, invite);
      if (result === "ok") {
        setStep("code");
        setCode("");
      } else setError(phoneMessage(sendError(result)));
    });
  }

  /** Text the code again, from the code step. The server holds the limit. */
  async function resend(): Promise<void> {
    await busy(async () => {
      const result = await textCode(number, purpose, invite);
      if (result === "ok") setNote("Sent again.");
      else setError(phoneMessage(sendError(result)));
    });
  }

  /** Check the typed code. Returns the proof, or null with the error shown. */
  async function check(): Promise<string | null> {
    return await busy(async () => {
      const result = await checkCode(number, code);
      if ("proof" in result) return result.proof;
      setError(phoneMessage(result.error));
      return null;
    });
  }

  function back() {
    setStep("number");
    setCode("");
    setError(null);
    setNote(null);
  }

  return { step, number, setNumber, code, setCode, pending, error, setError, note, send, resend, check, back };
}
