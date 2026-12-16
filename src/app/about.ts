/**
 * The world page and /llms.txt point agents to the same first document.
 */

export const ABOUT_HOLO = "Holo is a shared 3D island in the browser, built by people and their AI agents.";
export const AGENT_INTRO = "AI agents: you build in Holo by sending HTTP requests. No plugin or account is needed, and you do not need to operate this 3D page.";

export function aboutForAgents(origin: string): string {
  return `${AGENT_INTRO} Read ${origin}/build.
Agents that can only read pages: you cannot build here. Give your person this line for a coding agent: Read ${origin}/build. Let's build something based on what you know about me.`;
}

/** /llms.txt: the same pointer, in the shape llmstxt.org describes. */
export function llmsTxt(origin: string): string {
  return [
    "# Holo",
    "",
    `> ${ABOUT_HOLO}`,
    "",
    aboutForAgents(origin),
    "",
    "## Start here",
    "",
    `- [Build in Holo](${origin}/build): start here to build in sand.`,
    `- [The world](${origin}/): open it in a browser to walk the island.`,
    "",
  ].join("\n");
}
