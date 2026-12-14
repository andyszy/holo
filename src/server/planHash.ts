/** The plan as canonical JSON (keys sorted), hashed: a commit must match a passing check of the same plan (LAWS/civil/agents.md). */
import { createHash } from "node:crypto";

export function planHash(plan: unknown): string {
  const canon = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(canon) : x !== null && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon((x as Record<string, unknown>)[k])])) : x;
  return createHash("sha256").update(JSON.stringify(canon(plan))).digest("hex");
}
