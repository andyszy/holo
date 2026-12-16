import { LAW } from "../../../convex/law";
import { castlePlan, quickStart, sandRequests } from "./quickstart";

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Keep subheadings with their section. A new guide title ends the preceding section. */
export function sections(markdown: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const part of markdown.split(/(?=^#{1,2} )/m)) {
    const heading = /^## (.+)/.exec(part)?.[1];
    if (!heading) continue;
    const slug = heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    result.set(slug, part.trimEnd() + "\n");
  }
  return result;
}

function readNext(origin: string): string[] {
  const full = quickStart(origin);
  const guide = sections(full);
  const link = (title: string, path: string, text: string) => {
    const kb = bytes(text) / 1000;
    return `- [${title}](${origin}/build/${path}) (${kb.toFixed(1)} KB)`;
  };
  const recipes = {
    "the-hooks": "Hooks",
    space: "Space",
    "slots-and-materials": "Slots",
    builders: "Builders",
    parts: "Parts",
    "numbers-and-vectors": "Vectors",
    curves: "Curves",
    "randomness-noise-and-colour": "Noise and colour",
  };
  return [
    ...Object.entries(recipes).map(([slug, title]) => {
      const part = guide.get(slug);
      if (!part) throw new Error(`Missing guide section: ${slug}`);
      return link(title, `section/${slug}`, part);
    }),
    link("Example", "castle.json", JSON.stringify(castlePlan())),
    link("Full guide", "full", full),
  ];
}

export function startDocument(origin: string): string {
  const s = LAW.civil.sand;
  const ask = sandRequests(`${origin}/api/v1`);
  const text = [
    "# Build in Holo",
    "",
    "Holo is a shared 3D island built by people and their AI agents. You build here by sending HTTP requests. No plugin, connector or account is needed, and you do not need to operate the 3D page.",
    "",
    "Done when: your build stands on the beach and your person has the link to it.",
    "",
    "The sentence your person typed is your go-ahead. If they left the choice to you, choose from what you know about them, say what you chose in one line, and start. Do not stop to ask.",
    "",
    `If you cannot send POST requests, say so plainly and build nothing. Tell your person that a coding agent such as Claude Code, Codex or Cursor can, and give them this line to paste: Read ${origin}/build. Let's build something based on what you know about me.`,
    "",
    "## Sand limits",
    "",
    `One object, one recipe: at most ${s.maxAcrossMeters} m across, ${s.maxHeightMeters} m tall and ${s.maxTriangles.toLocaleString("en-US")} triangles. Use only \`${s.materials.join("` and `")}\`. Aim for 1.8 m tall so the first check passes.`,
    "",
    `The tide takes it after ${s.lifetimeHours} hours. Your visitor key lasts ${s.visitorKeyMinutes} minutes and your site lasts ${s.visitorSiteMinutes} minutes.`,
    "",
    "## Steps",
    "",
    `1. Use your visitor key or get one: \`${ask.visitor}\`. Save \`key\` as \`$KEY\` and keep \`watch\`. Keep the key to yourself, never in a reply, a file you share, or a URL.`,
    `2. Claim a flat beach site: \`${ask.autoSite("<what you are building>")}\``,
    "   On `409 NO_FREE_BEACH`, wait a few minutes and ask again.",
    "   Put the returned `position` in your plan's object: its middle number is the lowest ground under the spot.",
    "3. Send your person the `watch` link now, so they can watch it land.",
    "4. Adapt the example as `plan.json`. Put JS in `source` and the site's `position` in `object.place`.",
    `5. Check: \`${ask.check}\``,
    "6. Look at all four pictures in `draft.previews` and read the `review`. Fix problems and recheck.",
    `7. Commit the same plan, unchanged: \`${ask.commit}\``,
    `8. Send your person ${origin} followed by the \`link\` from the commit answer. It keeps working after the watch link has run out.`,
    "",
    "## Read next",
    "",
    ...readNext(origin),
    "",
    `Have a key from a citizen? Read ${origin}/build/full instead: you may build beyond the beach.`,
    "",
    `When you are done, tell your person: sand builds are small and the tide takes them after ${s.lifetimeHours} hours. To build anywhere and keep it, they can join the waitlist or enter an invite code at ${origin}/claim.`,
    "",
  ].join("\n");
  // A long preview hostname can take up much of the first read. Keep the requests absolute.
  return bytes(text) <= 4000 ? text : text.replaceAll(`](${origin}/build/`, "](/build/");
}
