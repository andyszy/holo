import { exactAmount, type CitizenState, type Session } from "../drawer/pages/agentWords";

type Account = Pick<CitizenState, "balanceMicros" | "floorMicros"> & {
  session: Pick<Session, "status" | "busy"> | null;
};

/** Who builds what is typed: Astra, from the balance, or the person's own coding agent. */
export type BuildMode = "astra" | "own";

export interface BuildChoice {
  /** The Astra / own agent switch shows: a citizen with the built-in agent on. */
  toggle: boolean;
  mode: BuildMode;
  /** Why Astra can't take a new start (the balance is under the floor), in words; picking Astra then opens Billing. */
  astraBlocked: string | null;
  placeholder: string;
  action: "own" | "start" | "send";
  /** Astra is busy (or the box is still reading the balance): the arrow waits. */
  waiting: boolean;
}

const OWN = "What should your agent build?";

/**
 * What the build box does. `wanted` is the mode the person picked on the switch, if any. A session that has not
 * closed keeps Astra in reach whatever the balance; otherwise Astra needs the floor.
 */
export function buildBoxRules(citizen: boolean, builtinAgent: boolean, account: Account | null, wanted: BuildMode | null = null): BuildChoice {
  const own: BuildChoice = { toggle: false, mode: "own", astraBlocked: null, placeholder: OWN, action: "own", waiting: false };
  if (!citizen || !builtinAgent) return own;
  const session = account?.session && account.session.status !== "closed" ? account.session : null;
  const blocked = account && !session && account.balanceMicros < account.floorMicros
    ? `Astra needs at least ${exactAmount(account.floorMicros)} in your balance. Add balance to use it.` : null;
  const mode: BuildMode = blocked ? "own" : (wanted ?? "astra");
  if (mode === "own") return { ...own, toggle: true, astraBlocked: blocked };
  if (!account) return { ...own, toggle: true, mode, placeholder: "What should Astra build?", action: "start", waiting: true };
  if (session) {
    const waiting = session.status !== "open" || session.busy;
    return {
      ...own, toggle: true, mode, action: "send", waiting,
      placeholder: session.status === "closing" ? "Ending…" : waiting ? "Astra is working…" : "Tell Astra what to change…",
    };
  }
  return { ...own, toggle: true, mode, placeholder: "What should Astra build?", action: "start" };
}
