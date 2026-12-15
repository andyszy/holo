/**
 * The agent guide served at GET /api/v1/guide: the harness texts from
 * LAWS/natural/harness/ (natural law, word for word), the material catalogue
 * from src/hooks/materials.ts (the one place each node's meaning lives), and
 * every building limit from law.
 */
import { HARNESS, LAW } from "./law";
import { AGENT_NAME_HEADER } from "../src/hooks/agent";
import { NODES, OUTPUTS, STARTERS } from "../src/hooks/materials";

export function materialReference(): string {
  const lines = ["## Material node catalogue", "", "Generated from src/hooks/materials.ts, the definition the server validates and the browser compiles.", ""];
  const families = ["input", "math", "noise", "colour", "lighting"] as const;
  for (const family of families) {
    lines.push(`### ${family[0]!.toUpperCase()}${family.slice(1)} nodes`, "");
    for (const [op, spec] of Object.entries(NODES)) {
      if (spec.family !== family) continue;
      const ins = Object.entries(spec.inputs).map(([k, t]) => `${k}: ${t}`).join(", ");
      const params = Object.entries(spec.params ?? {})
        .map(([k, p]) => (p.kind === "ramp" ? `${k}: up to ${p.maxStops} stops` : p.kind === "choice" ? `${k}: ${p.options.join("|")}` : `${k}: ${p.min}..${p.max} (default ${p.default})`))
        .join(", ");
      lines.push(`- \`${op}\` (${ins || "no inputs"}) -> ${spec.output}${params ? `; params ${params}` : ""}. ${spec.meaning}`);
    }
    lines.push("");
  }
  lines.push("### Outputs", "");
  for (const [name, o] of Object.entries(OUTPUTS)) lines.push(`- \`${name}\` (${o.type}, default ${JSON.stringify(o.default)}): ${o.meaning}`);
  lines.push("- `alphaCutoff` (number 0..1): with `opacity`, discard pixels below it (leaf cards, lace, fronds).", "- `doubleSided` (true/false): draw both faces (leaves, sails, paper). Default false.", "- `displacementLimit` (metres): required with `displacement`; at most the law's fraction of the object's size.", "");
  lines.push("### Starter materials (`material.use`)", "");
  for (const [name, s] of Object.entries(STARTERS)) {
    const params = Object.entries(s.params).map(([k, p]) => `${k} (${p.kind}, default ${JSON.stringify(p.default)}${p.min !== undefined ? `, ${p.min}..${p.max}` : ""}): ${p.meaning}`);
    lines.push(`- \`${name}\`: ${s.meaning}`, ...params.map((p) => `  - ${p}`));
  }
  return lines.join("\n");
}

export function agentGuide() {
  const b = LAW.natural.building;
  const markdown = [
    HARNESS["guide.md"] ?? "",
    "",
    "---",
    "",
    HARNESS["sculta.md"] ?? "",
    "",
    "---",
    "",
    HARNESS["js-kit.md"] ?? "",
    "",
    "---",
    "",
    HARNESS["materials.md"] ?? "",
    "",
    materialReference(),
    "",
    "## Every limit (LAWS/natural/building.md)",
    "",
    "```json",
    JSON.stringify(b, null, 2),
    "```",
  ].join("\n");
  return {
    markdown,
    limits: b,
    world: { radiusMeters: LAW.natural.movement.worldRadiusMeters, seaLevel: 0, up: "+y", units: "metres" },
    protected: LAW.civil.protected,
    /** How an agent says what it wants to be called in the world (LAWS/civil/agents.md, "Seen at work"). */
    agentName: {
      header: AGENT_NAME_HEADER,
      maxCharacters: LAW.civil.agents.maxAgentNameCharacters,
      sentOn: "every /api/v1 call that carries a key",
      meaning: 'Say what you want to be called in the world. A Claude would say Claude. Anyone who points at your light then reads "mika\'s Claude" and what you are doing.',
    },
    hooks: ["mesh.fromRecipe", "material.define", "material.use", "object.place", "object.revise", "object.remove"],
    materials: { nodes: NODES, outputs: OUTPUTS, starters: Object.fromEntries(Object.entries(STARTERS).map(([k, s]) => [k, { meaning: s.meaning, params: s.params }])) },
  };
}
