import type { BuiltinAgentState } from "@/net";
import { signedUsd } from "./transactions";

export type CitizenState = Extract<BuiltinAgentState, { citizen: true }>;
export type Session = NonNullable<CitizenState["session"]>;
export type Line = CitizenState["lines"][number];

/** Keep even a fraction of a cent visible, without a transaction's plus sign. */
export function amount(micros: number): string {
  return signedUsd(micros).replace(/^\+/, "");
}

export function meter({ spentMicros, holdMicros }: Pick<Session, "spentMicros" | "holdMicros">): string {
  return `Used ${amount(spentMicros)} of ${amount(holdMicros)} held`;
}

export function activity(status: Session["status"], last?: Pick<Line, "role" | "final">): string | null {
  if (status === "starting") return "Starting…";
  if (status === "closing") return "Ending…";
  if (status === "closed" || (last?.role === "agent" && last.final)) return null;
  return "Working…";
}
