import { exactAmount, type CitizenState, type Session } from "../drawer/pages/agentWords";

type Account = Pick<CitizenState, "balanceMicros" | "floorMicros"> & {
  session: Pick<Session, "status" | "busy"> | null;
};

interface BuildChoice {
  placeholder: string;
  note: string;
  link: "Become a citizen" | "How it's charged" | "Add balance" | null;
  showOwn: boolean;
  action: "own" | "start" | "send";
  button: string;
  disabled: boolean;
}

/** The box waits for the balance before offering a paid start. An existing turn takes precedence over a new start. */
export function buildBoxRules(citizen: boolean, builtinAgent: boolean, account: Account | null): BuildChoice {
  const own: BuildChoice = {
    placeholder: "What should we build?",
    note: citizen ? "Your own agent builds it, such as Claude Code or Codex." : "Your agent builds it in sand on the beach.",
    link: citizen ? null : "Become a citizen",
    showOwn: false,
    action: "own",
    button: "Build",
    disabled: false,
  };
  if (!citizen || !builtinAgent) return own;
  const astra: BuildChoice = {
    ...own, placeholder: "What should Astra build?", showOwn: true, action: "start", note: "Checking your balance…",
  };
  if (!account) return { ...astra, disabled: true };
  const { session, balanceMicros, floorMicros } = account;
  if (session && session.status !== "closed") {
    const waiting = session.status !== "open" || session.busy;
    return {
      ...astra,
      action: "send",
      placeholder: "Tell Astra what to change…",
      note: session.status === "closing" ? "The session is ending."
        : waiting ? "You can send when Astra answers." : `Balance: ${exactAmount(balanceMicros)}`,
      button: session.status === "closing" ? "Ending…" : waiting ? "Working…" : "Build",
      disabled: waiting,
    };
  }
  if (balanceMicros < floorMicros) {
    return { ...own, note: `Astra needs at least ${exactAmount(floorMicros)} in your balance.`, link: "Add balance", showOwn: true };
  }
  return {
    ...astra,
    note: `Astra builds it with your balance (${exactAmount(balanceMicros)}) and charges as it goes.`,
    link: "How it's charged",
  };
}
