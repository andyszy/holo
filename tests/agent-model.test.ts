import { describe, expect, test } from "vitest";

import { LAW } from "../convex/law";
import { normaliseModel, planAgent } from "../src/hooks/agent";

const law = LAW.civil.agents;

describe("the agent's model (LAWS/civil/agents.md)", () => {
  test("names are normalised", () => {
    expect(normaliseModel("GPT-6.3 Astra")).toBe("gpt-6-3-astra");
    expect(normaliseModel("  anthropic/Claude_Sonnet 5 ")).toBe("anthropic-claude-sonnet-5");
  });

  test("the plan's agent is read leniently, and the placeholder names nothing", () => {
    expect(planAgent({ calls: [] }, law)).toEqual({ model: null, harness: null });
    expect(planAgent({ agent: { model: "Claude Opus 5.5", harness: "Claude Code" } }, law)).toEqual({ model: "claude-opus-5-5", harness: "claude-code" });
    expect(planAgent({ agent: { model: "<your model's name>" } }, law).model).toBeNull();
    expect(planAgent({ agent: "claude" }, law).problem).toBeTruthy();
    expect(planAgent({ agent: { model: "x".repeat(law.maxModelNameCharacters + 1) } }, law).problem).toBeTruthy();
  });
});
