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
export function buildPrompt(host: string, key: string | null, kind: "citizen" | "visitor" = "citizen"): string {
  if (key === null) return `Read ${host}/build. Let's build something in sand based on what you know about me.`;
  return kind === "visitor"
    ? `Read ${host}/build. My visitor key is ${key}. Let's build something in sand based on what you know about me.`
    : `Read ${host}/build. My Holo key is ${key}. Let's build something based on what you know about me.`;
}
