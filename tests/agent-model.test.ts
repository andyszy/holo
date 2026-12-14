import { describe, expect, test } from "vitest";

import { LAW } from "../convex/law";
import { isListed, normaliseModel, planAgent } from "../src/hooks/agent";

const law = LAW.civil.agents;

describe("the agent's model (LAWS/civil/agents.md)", () => {
  test("names are normalised", () => {
    expect(normaliseModel("GPT-6.3 Astra")).toBe("gpt-6-3-astra");
    expect(normaliseModel("  anthropic/Claude_Sonnet 5 ")).toBe("anthropic-claude-sonnet-5");
  });

  test("listed models contain an entry", () => {
    expect(isListed("claude-sonnet-5-5", law)).toBe(true);
    expect(isListed("anthropic/claude-sonnet-5", law)).toBe(true);
    expect(isListed("GPT-6 Astra", law)).toBe(true);
    expect(isListed("claude-sonnet-4-5", law)).toBe(false);
    expect(isListed("gpt-6-luna", law)).toBe(false);
    expect(isListed("gpt-6-sol", law)).toBe(false);
    expect(isListed("", law)).toBe(false);
  });

  test("the plan's agent is read leniently, and the placeholder names nothing", () => {
    expect(planAgent({ calls: [] }, law)).toEqual({ model: null, harness: null });
    expect(planAgent({ agent: { model: "Claude Opus 5.5", harness: "Claude Code" } }, law)).toEqual({ model: "claude-opus-5-5", harness: "claude-code" });
    expect(planAgent({ agent: { model: "<your model's name>" } }, law).model).toBeNull();
    expect(planAgent({ agent: "claude" }, law).problem).toBeTruthy();
    expect(planAgent({ agent: { model: "x".repeat(law.maxModelNameCharacters + 1) } }, law).problem).toBeTruthy();
  });
});
