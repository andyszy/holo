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
 * The line to copy. A citizen's carries their agent key and builds anything
 * the law allows. A visitor's builds in sand, and carries the visitor key
 * their page got for them when there is one, so their agent can ask where
 * they stand.
 */
export function buildPrompt(host: string, key: string | null, kind: "citizen" | "visitor" = "citizen", idea?: string): string {
  const sand = kind === "visitor" || key === null ? " in sand" : "";
  const identity = key === null ? "" : ` My ${kind === "visitor" ? "visitor" : "Holo"} key is ${key}.`;
  const line = idea?.split(/[\r\n\u2028\u2029]/).map((part) => part.trim()).filter(Boolean).join(" ");
  const request = line ? `this${sand}: ${line}` : `something${sand} based on what you know about me.`;
  return `Read ${host}/build.${identity} Let's build ${request}`;
}
