/**
 * The line "Build something" gives a person to paste to their own agent, and
 * the same line with the key masked for the screen.
 */

/** "holo_ak_••••" and the key's last four characters, so a screenshot never shows the key. */
export function maskKey(key: string): string {
  const prefix = key.startsWith("holo_ak_") ? "holo_ak_" : "";
  return `${prefix}••••${key.slice(-4)}`;
}

/** The line to copy. A citizen's carries their key; a visitor's builds in sand. */
export function buildPrompt(host: string, key: string | null): string {
  return key === null
    ? `Read ${host}/build. Let's build something in sand based on what you know about me.`
    : `Read ${host}/build. My Holo key is ${key}. Let's build something based on what you know about me.`;
}
