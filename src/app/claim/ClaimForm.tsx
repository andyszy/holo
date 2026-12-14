"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";

import { LAW } from "../../../convex/law";
import { claim, identifyCode, type Me, redeemInvite, signOut, watchMe } from "@/net";
import { FONT } from "../ui/kit";

const MESSAGES: Record<string, string> = {
  INVALID_CODE: "That code doesn't open anything. Check it and try again.",
  CODE_USED: "That code has already been used. Each code works once.",
  CODE_EXPIRED: "That invite has run out. Ask the citizen who sent it for a new one.",
  CODE_CANCELLED: "That invite was cancelled. Ask the citizen who sent it for a new one.",
  SLOW_DOWN: "Too many tries just now. Wait a minute, then try again.",
  BAD_NAME: "A name is 2 to 24 characters: lowercase letters, digits and hyphens, starting with a letter.",
  NAME_RESERVED: "That name is kept back by law.",
  NAME_TAKEN: "That name belongs to another citizen.",
  NO_SERVER: "This copy of Holo isn't connected to a server.",
};

const law = LAW.civil.citizenship;

/** What is wrong with a name as typed, in a few words, or null if the law allows it. Whether it is taken is the server's answer. */
function nameTrouble(name: string): string | null {
  if (name === "") return null;
  if (!/^[a-z]/.test(name)) return "Starts with a letter";
  if (/[^a-z0-9-]/.test(name)) return "Lowercase letters, digits and hyphens only";
  if (name.length < 2) return "At least 2 characters";
  if (name.length > 24) return "At most 24 characters";
  if (!new RegExp(law.namePattern).test(name)) return MESSAGES.BAD_NAME!;
  if (law.reservedNames.includes(name) || name === law.foundingCitizenName) return "Kept back by law";
  return null;
}

type Step = { kind: "code" } | { kind: "name"; code: string } | { kind: "confirm"; code: string; name: string };

export default function ClaimForm() {
  const [step, setStep] = useState<Step>({ kind: "code" });
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => watchMe(setMe), []);

  if (me) {
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Welcome, {me.name}.</h1>
        <p>This browser is signed in. Your name is yours for good.</p>
        <p>
          <Link href="/" style={styles.link}>
            Go to the island
          </Link>
          {" · "}
          <button type="button" style={styles.textButton} onClick={() => void signOut()}>
            Sign out
          </button>
        </p>
      </main>
    );
  }

  async function run(work: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await work();
    } catch {
      setError("Something went wrong. Try again in a moment.");
    } finally {
      setPending(false);
    }
  }

  function submitCode(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const kind = await identifyCode(code);
      if (kind === "invite") {
        setStep({ kind: "name", code });
        setCode("");
        return;
      }
      if (kind !== "claim") {
        setError(MESSAGES[kind] ?? "Something went wrong.");
        return;
      }
      // The sovereign's claim code, exactly as before.
      const result = await claim(code);
      if (result === "ok") setCode("");
      else setError(MESSAGES[result] ?? "Something went wrong.");
    });
  }

  if (step.kind === "name") {
    const trouble = nameTrouble(name);
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Choose your name</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name === "" || trouble) return;
            setError(null);
            setStep({ kind: "confirm", code: step.code, name });
          }}
        >
          <label htmlFor="claim-name" style={styles.label}>
            Name
          </label>
          <input
            id="claim-name"
            name="claim-name"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={64}
            value={name}
            onChange={(e) => {
              setName(e.target.value.toLowerCase().replace(/\s/g, ""));
              setError(null);
            }}
            aria-describedby="claim-name-state"
            aria-invalid={trouble ? true : undefined}
            style={{ ...styles.input, letterSpacing: 0 }}
          />
          <p id="claim-name-state" aria-live="polite" style={trouble ? styles.trouble : styles.note}>
            {trouble ?? "Your name is permanent."}
          </p>
          <button type="submit" disabled={name === "" || trouble !== null} style={{ ...styles.button, opacity: name === "" || trouble !== null ? 0.55 : 1 }}>
            Continue
          </button>
          {error ? (
            <p role="alert" style={styles.error}>
              {error}
            </p>
          ) : null}
        </form>
      </main>
    );
  }

  if (step.kind === "confirm") {
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Become {step.name}?</h1>
        <p style={{ margin: "0 0 6px" }}>Your name can never change, and no one else can ever have it.</p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            disabled={pending}
            style={styles.button}
            onClick={() =>
              void run(async () => {
                const result = await redeemInvite(step.code, step.name);
                if (result === "ok") return;
                setError(MESSAGES[result] ?? "Something went wrong.");
                // A name the server refused goes back to the name step; a code that stopped working, to the code step.
                if (result === "NAME_TAKEN" || result === "NAME_RESERVED" || result === "BAD_NAME") setStep({ kind: "name", code: step.code });
                else if (result !== "SLOW_DOWN" && result !== "NO_SERVER") setStep({ kind: "code" });
              })
            }
          >
            {pending ? "Joining…" : `Become ${step.name}`}
          </button>
          <button type="button" disabled={pending} style={{ ...styles.textButton, marginTop: 14 }} onClick={() => setStep({ kind: "name", code: step.code })}>
            Change name
          </button>
        </div>
        {error ? (
          <p role="alert" style={styles.error}>
            {error}
          </p>
        ) : null}
      </main>
    );
  }

  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Claim your name</h1>
      <form onSubmit={submitCode}>
        <label htmlFor="claim-code" style={styles.label}>
          Invite code
        </label>
        <input
          id="claim-code"
          name="claim-code"
          type="password"
          autoComplete="one-time-code"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
          disabled={pending}
          style={styles.input}
        />
        <button type="submit" disabled={pending || code.trim() === ""} style={styles.button}>
          {pending ? "Checking…" : "Continue"}
        </button>
        {error ? (
          <p role="alert" style={styles.error}>
            {error}
          </p>
        ) : null}
      </form>
    </main>
  );
}

const styles = {
  main: {
    maxWidth: 420,
    margin: "18vh auto",
    padding: "0 24px",
    color: "#e8eef2",
    font: `16px/1.5 ${FONT}`,
  },
  h1: { fontSize: 28, fontWeight: 600, margin: "0 0 20px" },
  label: { display: "block", marginBottom: 8, opacity: 0.8 },
  input: {
    width: "100%",
    boxSizing: "border-box" as const,
    padding: "12px 14px",
    fontSize: 18,
    letterSpacing: 2,
    borderRadius: 10,
    border: "1px solid #3a4650",
    background: "#0f171d",
    color: "inherit",
    fontFamily: "inherit",
  },
  note: { margin: "8px 0 0", fontSize: 14, opacity: 0.8 },
  trouble: { margin: "8px 0 0", fontSize: 14, color: "#ffb4a8" },
  button: {
    marginTop: 14,
    padding: "10px 20px",
    fontSize: 16,
    borderRadius: 10,
    border: 0,
    background: "#e8eef2",
    color: "#0b1116",
    cursor: "pointer",
    fontFamily: "inherit",
  },
  error: { color: "#ffb4a8", marginTop: 14 },
  link: { color: "#9fd3ff" },
  textButton: { background: "none", border: 0, color: "#9fd3ff", cursor: "pointer", font: "inherit", padding: 0, textDecoration: "underline" },
};
