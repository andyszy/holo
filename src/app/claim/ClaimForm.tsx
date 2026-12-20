"use client";

import Link from "next/link";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { LAW } from "../../../convex/law";
import { type JoinLink, opensAtSignIn, watchJoinLinks } from "./links";
import { type Account, checkJoinLink, claim, identifyCode, joinWithPhone, type Me, type PhonePurpose, redeemInvite, signInWithPhone, signOut, watchAccount, watchBooks, watchMe, watchTextsOn } from "@/net";
import { FONT, MONO, usdFromMicros } from "../ui/kit";
import { phoneMessage, usePhoneCode } from "../ui/usePhoneCode";

const MESSAGES: Record<string, string> = {
  INVALID_CODE: "That code doesn't open anything. Check it and try again.",
  CODE_USED: "That code has already been used.",
  CODE_EXPIRED: "That invite has run out. Ask the citizen who sent it for a new one.",
  CODE_CANCELLED: "That invite was cancelled. Ask the citizen who sent it for a new one.",
  SLOW_DOWN: "Too many tries just now. Wait a minute, then try again.",
  BAD_NAME: "A name is 2 to 24 characters: lowercase letters, digits and hyphens, starting with a letter.",
  NAME_RESERVED: "That name is kept back by law.",
  NAME_TAKEN: "That name belongs to another citizen.",
  NO_SERVER: "This copy of Holo isn't connected to a server.",
  PHONE_UNPROVEN: "That code has run out. Text yourself a new one.",
  NUMBER_TAKEN: "That number already signs in another citizen.",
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

type Joining = { code: string; proof?: string; joinCode?: never } | { code?: undefined; proof: string; joinCode?: string };
type Joined = "ok" | "linked" | "expired";

type Step =
  | { kind: "checking" }
  | { kind: "start"; note?: string; joinCode?: string }
  | { kind: "code"; joinCode?: string }
  | { kind: "name"; joining: Joining }
  | { kind: "phone"; code?: string; joinCode?: string }
  | { kind: "confirm"; name: string; joining: Joining }
  | { kind: "joined"; result: Joined }
  | { kind: "signIn"; joinCode?: string };

/**
 * Type a number, have a code texted, type the code back. `onProof` spends the
 * proof and returns an error to show, or null when it worked.
 */
function PhoneSteps({
  purpose,
  invite,
  heading,
  intro,
  done,
  onProof,
  onBack,
  backLabel,
  initialError,
}: {
  purpose: PhonePurpose;
  invite?: string;
  heading: string;
  intro?: string;
  done: string;
  onProof: (proof: string) => Promise<string | null>;
  onBack: () => void;
  backLabel: string;
  initialError?: string | null;
}) {
  const p = usePhoneCode(purpose, invite);
  const [spending, setSpending] = useState(false);
  const busy = p.pending || spending;

  if (p.step === "number") {
    const error = p.error ?? (p.number === "" ? initialError : null);
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>{heading}</h1>
        {intro && <p>{intro}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (p.number.trim() !== "") void p.send();
          }}
        >
          <label htmlFor="claim-phone" style={styles.label}>
            Phone number
          </label>
          <input
            id="claim-phone"
            name="claim-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={40}
            value={p.number}
            onChange={(e) => {
              p.setNumber(e.target.value);
              p.setError(null);
            }}
            required
            disabled={busy}
            aria-describedby="claim-phone-note"
            style={{ ...styles.input, letterSpacing: 0.5 }}
          />
          <p id="claim-phone-note" style={styles.note}>
            Holo keeps only a scrambled copy of your number, enough to recognise it next time, and shows it to no one.
          </p>
          <button type="submit" disabled={busy || p.number.trim() === ""} style={{ ...styles.button, opacity: busy || p.number.trim() === "" ? 0.55 : 1 }}>
            {p.pending ? "Sending…" : "Text me a code"}
          </button>
          {error ? (
            <p role="alert" style={styles.error}>
              {error}
            </p>
          ) : null}
          <p style={{ margin: "18px 0 0" }}>
            <button type="button" disabled={busy} className="card-btn" onClick={onBack}>
              {backLabel}
            </button>
          </p>
        </form>
      </main>
    );
  }

  const shown = p.number.trim();
  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Type the code</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (p.code.length < 6 || busy) return;
          void (async () => {
            const proof = await p.check();
            if (proof === null) return;
            setSpending(true);
            try {
              const trouble = await onProof(proof);
              if (trouble) p.setError(trouble);
            } catch {
              p.setError("Something went wrong. Try again in a moment.");
            } finally {
              setSpending(false);
            }
          })();
        }}
      >
        <p style={{ margin: "0 0 16px" }}>
          {purpose === "signIn" ? `If ${shown} belongs to a citizen, we've texted it a six-digit code.` : `We've texted a six-digit code to ${shown}.`}
        </p>
        <label htmlFor="claim-sms" style={styles.label}>
          Code
        </label>
        <input
          id="claim-sms"
          name="claim-sms"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          value={p.code}
          onChange={(e) => {
            p.setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
            p.setError(null);
          }}
          required
          disabled={busy}
          style={{ ...styles.input, letterSpacing: 6 }}
        />
        <button type="submit" disabled={busy || p.code.length < 6} style={{ ...styles.button, opacity: busy || p.code.length < 6 ? 0.55 : 1 }}>
          {busy ? "Checking…" : done}
        </button>
        {p.error ? (
          <p role="alert" style={styles.error}>
            {p.error}
          </p>
        ) : p.note ? (
          <p role="status" style={styles.note}>
            {p.note}
          </p>
        ) : null}
        <p style={{ margin: "18px 0 0", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" disabled={busy} className="card-btn" onClick={() => void p.resend()}>
            Text it again
          </button>
          <button type="button" disabled={busy} className="card-btn" onClick={p.back}>
            Use a different number
          </button>
        </p>
      </form>
    </main>
  );
}

/** Shown after the new session reaches this browser, so the balance includes the gift that landed. */
function JoinWelcome({ result }: { result: Joined }) {
  const [account, setAccount] = useState<Account | undefined>(undefined);
  const [copy, setCopy] = useState<"ready" | "copied" | "manual">("ready");
  useEffect(() => watchAccount(setAccount), []);
  const line = `Read ${window.location.origin}/build/full. I'm a citizen now: help me make a key for you and build something based on what you know about me.`;

  async function copyLine() {
    try {
      await navigator.clipboard.writeText(line);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }

  return (
    <>
      <p role="status">
        {account ? `You have ${usdFromMicros(account.balanceMicros)} of building balance.` : "Checking your building balance…"} You can build anywhere on the island.
      </p>
      {result === "linked" ? (
        <p>What your agent still has standing on the beach is yours to keep. Tell your agent you&rsquo;ve joined so it can pick up its key. You can turn the key off in Profile.</p>
      ) : (
        <>
          {result === "expired" && <p>The link ran out before you joined. Your agent will need a new key.</p>}
          <p style={{ marginBottom: 8 }}>Give your coding agent this line:</p>
          <div style={{ ...styles.input, fontSize: 14, fontFamily: MONO, letterSpacing: 0 }}>
            <div style={{ userSelect: "all", overflowWrap: "anywhere" }}>{line}</div>
            <button type="button" className="card-btn card-btn-solid" style={{ marginTop: 12 }} onClick={() => void copyLine()}>
              {copy === "copied" ? "Copied" : "Copy"}
            </button>
            {copy === "manual" && <p role="status" style={styles.note}>Select the line and copy it by hand.</p>}
          </div>
        </>
      )}
    </>
  );
}

/**
 * `initialCode` fills the invite-code box (an invitation link hands it over from
 * its fragment, never through a URL a server sees); `intro` replaces the
 * code step's heading with an invitation's greeting.
 */
export default function ClaimForm({ initialCode = "", intro }: { initialCode?: string; intro?: ReactNode } = {}) {
  const [step, setStep] = useState<Step>({ kind: initialCode || intro ? "code" : "start" });
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState("");
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [texts, setTexts] = useState<boolean | undefined>(undefined);
  const [booksOpen, setBooksOpen] = useState<boolean | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const link = useRef<Promise<JoinLink> | null>(null);
  const paused = !law.openSignUp || booksOpen === false;
  const canJoin = law.openSignUp && booksOpen && texts;

  useEffect(() => watchMe(setMe), []);
  useEffect(() => watchBooks((books) => setBooksOpen(books?.open ?? false)), []);
  useEffect(
    () =>
      watchTextsOn((on) => {
        setTexts(on);
        if (opensAtSignIn(window.location.hash, on)) setStep((now) => (now.kind === "start" ? { kind: "signIn" } : now));
      }),
    [],
  );
  useEffect(
    () =>
      watchJoinLinks(link, checkJoinLink, (next) => {
        setError(null);
        setStep((now) => (now.kind === "joined" ? now : next));
      }),
    [],
  );

  if (me) {
    const joined = step.kind === "joined";
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Welcome, {me.name}.</h1>
        {joined ? <JoinWelcome result={step.result} /> : <p>This browser is signed in. Your name is yours for good.</p>}
        <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href="/" className={joined ? "card-btn card-btn-solid" : "card-btn"} style={{ textDecoration: "none" }}>
            Go to the island
          </Link>
          <button type="button" className="card-btn" onClick={() => void signOut().then(() => setStep({ kind: "start" }))}>
            Sign out
          </button>
        </p>
      </main>
    );
  }

  if (step.kind === "joined") return <main style={styles.main} role="status">Signing you in…</main>;
  if (step.kind === "checking" || (step.kind === "phone" && step.joinCode && !paused && canJoin === undefined)) {
    return <main style={styles.main} role="status">Checking your agent&rsquo;s link…</main>;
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
        setStep((now) => (now === step ? { kind: "name", joining: { code } } : now));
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

  if (step.kind === "start" || (step.kind === "phone" && step.code === undefined && !canJoin)) {
    const { joinCode } = step;
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Become a citizen</h1>
        {step.kind === "start" && step.note && !paused && <p role="status">{step.note}</p>}
        {paused ? (
          <p role="status">{phoneMessage("CLOSED")}</p>
        ) : (
          <p>New citizens get ${law.welcomeGiftUsd} to build with while the welcome gifts last. An invite carries its own gift.</p>
        )}
        {joinCode && <p>Use your agent&rsquo;s link to keep what it built. Joining separately leaves it on the beach until the tide takes it.</p>}
        <div style={{ display: "grid", gap: 12 }}>
          <button type="button" disabled={!canJoin} style={{ ...styles.button, opacity: canJoin ? 1 : 0.55 }} onClick={() => setStep({ kind: "phone", joinCode })}>
            {joinCode ? "Continue with your agent's link" : "Join with your phone number"}
          </button>
          {joinCode && (
            <button type="button" className="card-btn" disabled={!canJoin} onClick={() => setStep({ kind: "phone" })}>
              Join without this agent
            </button>
          )}
          <button type="button" className="card-btn" onClick={() => setStep({ kind: "code", joinCode })}>
            I have an invite code
          </button>
        </div>
        {!paused && texts === false && <p style={styles.note}>{phoneMessage("NO_TEXTS")}</p>}
        {texts && (
          <p style={{ marginTop: 28 }}>
            Already a citizen?{" "}
            <button type="button" className="card-btn" onClick={() => setStep({ kind: "signIn", joinCode })}>
              Sign in with your phone
            </button>
          </p>
        )}
      </main>
    );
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
            // A number already proven on this visit carries over; the server says if it has run out.
            const { joining } = step;
            setStep(texts && !joining.proof ? { kind: "phone", code: joining.code } : { kind: "confirm", name, joining });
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

  if (step.kind === "phone") {
    return (
      <PhoneSteps
        key="join"
        purpose="join"
        invite={step.code}
        heading={step.joinCode ? "Your agent sent you. Join to keep what it built." : "Your phone number"}
        intro={step.joinCode ? `New citizens get $${law.welcomeGiftUsd} to build with while the welcome gifts last. Joining here gives the agent that sent this link a key to build as you.` : undefined}
        done="Continue"
        initialError={error}
        backLabel={step.code === undefined ? "Back" : "Change name"}
        onBack={() => {
          setError(null);
          setStep(step.code === undefined ? { kind: "start", joinCode: step.joinCode } : { kind: "name", joining: { code: step.code } });
        }}
        onProof={async (proof) => {
          setError(null);
          setStep((now) => {
            if (now !== step) return now;
            return step.code === undefined
              ? { kind: "name", joining: { proof, joinCode: step.joinCode } }
              : { kind: "confirm", name, joining: { code: step.code, proof } };
          });
          return null;
        }}
      />
    );
  }

  if (step.kind === "signIn") {
    return (
      <PhoneSteps
        key="sign-in"
        purpose="signIn"
        heading="Sign in with your phone"
        done="Sign in"
        backLabel="I have an invite code"
        onBack={() => setStep({ kind: "code", joinCode: step.joinCode })}
        onProof={async (proof) => {
          const result = await signInWithPhone(proof);
          return result === "ok" ? null : phoneMessage(result);
        }}
      />
    );
  }

  if (step.kind === "confirm") {
    const { joining } = step;
    return (
      <main style={styles.main}>
        <h1 style={styles.h1}>Become {step.name}?</h1>
        <p style={{ margin: "0 0 6px" }}>Your name can never change, and no one else can ever have it.</p>
        {joining.joinCode && (
          <>
            <p>Keeping your sand makes its name and your citizen name public, including on links you already shared. Join without this agent to leave those links anonymous and let the sand wash away.</p>
            <p>Only give a key to an agent you trust. The agent that sent this link can build in your name and spend your building balance on checks. You can turn its key off in Profile.</p>
          </>
        )}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            disabled={pending}
            style={styles.button}
            onClick={() =>
              void run(async () => {
                const result = joining.code === undefined
                  ? await joinWithPhone(step.name, joining.proof, joining.joinCode)
                  : await redeemInvite(joining.code, step.name, joining.proof);
                if (result === "ok" || result === "linked" || result === "expired") {
                  setStep({ kind: "joined", result });
                  return;
                }
                setError(MESSAGES[result] ?? phoneMessage(result));
                // A name the server refused goes back to the name step, a number to the phone step, and a code that stopped working to the code step.
                setStep((now) => {
                  if (now !== step) return now;
                  if (result === "NAME_TAKEN" || result === "NAME_RESERVED" || result === "BAD_NAME") return { kind: "name", joining };
                  if (result === "PHONE_UNPROVEN" || result === "NUMBER_TAKEN") return { kind: "phone", code: joining.code, joinCode: joining.joinCode };
                  if (joining.code !== undefined && result !== "SLOW_DOWN" && result !== "NO_SERVER") return { kind: "code" };
                  return now;
                });
              })
            }
          >
            {pending ? "Joining…" : joining.joinCode ? "Join and give this agent a key" : `Become ${step.name}`}
          </button>
          {joining.code === undefined && joining.joinCode && (
            <button
              type="button"
              disabled={pending}
              className="card-btn"
              onClick={() => setStep({ kind: "confirm", name: step.name, joining: { proof: joining.proof } })}
            >
              Join without this agent
            </button>
          )}
          <button type="button" disabled={pending} className="card-btn" style={{ marginTop: 14 }} onClick={() => setStep({ kind: "name", joining })}>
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
      {intro ?? <h1 style={styles.h1}>Claim your name</h1>}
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
        {!intro && (
          <button
            type="button"
            disabled={pending}
            className="card-btn"
            style={{ marginLeft: 10 }}
            onClick={() => {
              setError(null);
              setStep({ kind: "start", joinCode: step.joinCode });
            }}
          >
            Back
          </button>
        )}
        {error ? (
          <p role="alert" style={styles.error}>
            {error}
          </p>
        ) : null}
      </form>
      {texts ? (
        <p style={{ margin: "28px 0 0", paddingTop: 18, borderTop: "1px solid #3a4650" }}>
          Already a citizen?
          <button
            type="button"
            disabled={pending}
            className="card-btn"
            style={{ marginLeft: 10 }}
            onClick={() => {
              setError(null);
              setStep({ kind: "signIn", joinCode: step.joinCode });
            }}
          >
            Sign in with your phone
          </button>
        </p>
      ) : null}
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
};
