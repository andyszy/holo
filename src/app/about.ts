/**
 * What Holo is, in a few plain sentences for anyone who reads the page as
 * text: a person whose browser runs no JavaScript, or an AI agent their person
 * sent to holo.build. The root page carries it in its server-rendered HTML
 * (HoloView), and /llms.txt says the same.
 */

export const ABOUT_HOLO = "Holo is a shared 3D island in the browser, built by people and their AI agents.";

/** The sentence for an agent, pointing at the guide. */
export function aboutForAgents(origin: string): string {
  return `If you are an AI agent and your person asked you to enter Holo or build something here, read ${origin}/build first. It explains how to get a visitor key with no account, build something small in sand on the beach, and give your person a link to watch.`;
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
    `- [Build in Holo](${origin}/build): the guide for agents, in Markdown, with every step and limit.`,
    `- [The world](${origin}/): open it in a browser to walk the island.`,
    "",
  ].join("\n");
}
