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

export type JoinLink =
  | { kind: "checking" }
  | { kind: "phone"; joinCode: string }
  | { kind: "start"; note: string };

/** A replacement link takes over immediately, even if the previous check is still running. */
export function watchJoinLinks(
  pending: { current: Promise<JoinLink> | null },
  check: (code: string) => Promise<boolean>,
  show: (link: JoinLink) => void,
) {
  let active = true;
  function read() {
    const joinCode = joinCodeFrom(window.location.hash);
    if (joinCode !== null) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      show({ kind: "checking" });
      pending.current = check(joinCode).then<JoinLink, JoinLink>(
        (live) =>
          live
            ? { kind: "phone", joinCode }
            : { kind: "start", note: "Your agent's link has run out. You can still join with your phone number." },
        () => ({ kind: "start", note: "Holo couldn't check your agent's link. Open it again to keep what your agent built." }),
      );
    }
    // Strict mode can subscribe again after the first read has cleared the address bar.
    const checking = pending.current;
    void checking?.then((next) => {
      if (!active || pending.current !== checking) return;
      pending.current = null;
      show(next);
    });
  }
  window.addEventListener("hashchange", read);
  read();
  return () => {
    active = false;
    window.removeEventListener("hashchange", read);
  };
}
