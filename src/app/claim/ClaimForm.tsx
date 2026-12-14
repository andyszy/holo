"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { claim, type Me, signOut, watchMe } from "@/net";

const MESSAGES: Record<string, string> = {
  INVALID_CODE: "That code doesn't open anything. Check it and try again.",
  CODE_USED: "That code has already been used. Each code works once.",
  NO_SERVER: "This copy of Holo isn't connected to a server.",
};

export default function ClaimForm() {
  const [code, setCode] = useState("");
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

  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Claim your name</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          setPending(true);
          try {
            const result = await claim(code);
            if (result === "ok") setCode("");
            else setError(MESSAGES[result] ?? "Something went wrong.");
          } catch {
            setError("Something went wrong. Try again in a moment.");
          } finally {
            setPending(false);
          }
        }}
      >
        <label htmlFor="claim-code" style={styles.label}>
          Claim code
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
          {pending ? "Checking…" : "Claim"}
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
    font: "16px/1.5 system-ui, sans-serif",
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
  },
  button: {
    marginTop: 14,
    padding: "10px 20px",
    fontSize: 16,
    borderRadius: 10,
    border: 0,
    background: "#e8eef2",
    color: "#0b1116",
    cursor: "pointer",
  },
  error: { color: "#ffb4a8", marginTop: 14 },
  link: { color: "#9fd3ff" },
  textButton: { background: "none", border: 0, color: "#9fd3ff", cursor: "pointer", font: "inherit", padding: 0 },
};
