/**
 * Where a citizen signs in again: the claim page, opened at its phone step.
 * The fragment never reaches the server.
 */
export const SIGN_IN_HASH = "#sign-in";
export const SIGN_IN_HREF = `/claim${SIGN_IN_HASH}`;

/** Whether the claim page should open at signing in with a phone: asked for in the address, and this world can text. */
export function opensAtSignIn(hash: string, textsOn: boolean): boolean {
  return textsOn && hash === SIGN_IN_HASH;
}

/** Null for an ordinary visit. A malformed join link gets the same answer as a spent one. */
export function joinCodeFrom(hash: string): string | null {
  if (!hash.startsWith("#join=")) return null;
  const code = hash.slice("#join=".length);
  return code.length <= 100 ? code : "";
}
