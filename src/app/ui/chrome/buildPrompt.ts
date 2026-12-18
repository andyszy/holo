/**
 * The line "Build something" gives a person to paste to their own agent, and
 * the same line with the key masked for the screen.
 */

/** The key's prefix ("holo_ak_" or "holo_vk_"), "••••" and its last four characters, so a screenshot never shows the key. */
export function maskKey(key: string): string {
  const prefix = /^holo_[av]k_/.exec(key)?.[0] ?? "";
  return `${prefix}••••${key.slice(-4)}`;
}

/**
 * The line to copy. A citizen's carries their agent key, starts at the full
 * guide and builds anything the law allows. A visitor's builds in sand and
 * keeps the visitor quick start, carrying the visitor key their page got for
 * them when there is one, so their agent can ask where they stand.
 */
export function buildPrompt(host: string, key: string | null, kind: "citizen" | "visitor" = "citizen", idea?: string): string {
  const sand = kind === "visitor" || key === null ? " in sand" : "";
  const guide = kind === "citizen" && key !== null ? "/build/full" : "/build";
  const identity = key === null ? "" : ` My ${kind === "visitor" ? "visitor" : "Holo"} key is ${key}.`;
  const line = idea?.split(/[\r\n\u2028\u2029]/).map((part) => part.trim()).filter(Boolean).join(" ");
  const request = line ? `this${sand}: ${line}` : `something${sand} based on what you know about me.`;
  const petition = kind === "visitor" || key === null
    ? "A visitor can make a small sand sculpture, not carve a walkable cave. If a real limit blocks my idea, explain that a citizen can petition to change it; a visitor cannot ask the steward or file."
    : "If a real limit blocks my original idea, read the docket, then offer to draft a petition to change it even if a smaller version works. Keep my stated scope; don't invent a number. Don't file until I approve the exact public words.";
  return `Read ${host}${guide}.${identity} Let's build ${request} Check what is already legal first, including connected hidden cave branches. ${petition}`;
}
