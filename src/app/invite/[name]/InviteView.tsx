"use client";

import { useEffect, useRef, useState } from "react";

import ClaimForm from "../../claim/ClaimForm";
import { TAGLINE, codeFromFragment, invitationHeadline } from "../invitation";

/**
 * The invitation page: the island at the hour before sunset, the inviter's
 * greeting, and the ordinary join flow with the code from the link's fragment
 * already in the box. The fragment is read here, in the browser, and then
 * taken out of the address bar; it never travels to a server.
 */
export default function InviteView({ inviter, gift }: { inviter: string | null; gift: number | null }) {
  // undefined until the fragment has been read on this visit.
  const [code, setCode] = useState<string | null | undefined>(undefined);

  // Held here so a second run of the effect (React's strict mode) still finds what the first took out of the address bar.
  const taken = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (taken.current === undefined) {
      taken.current = codeFromFragment(window.location.hash);
      if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
    // Reading the address bar is a one-time sync from outside React.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCode(taken.current);
  }, []);

  if (code === undefined) return null;

  const form = <ClaimForm key={code ?? ""} initialCode={code ?? ""} intro={inviter ? <Greeting inviter={inviter} gift={gift} filled={code !== null} /> : undefined} />;
  if (!inviter) return form;

  return (
    <div className="invite-page">
      <style>{CSS}</style>
      <div className="invite-scene" aria-hidden="true" />
      <div className="invite-column">{form}</div>
    </div>
  );
}

function Greeting({ inviter, gift, filled }: { inviter: string; gift: number | null; filled: boolean }) {
  return (
    <>
      <h1 style={{ fontSize: 34, lineHeight: 1.12, fontWeight: 700, letterSpacing: "-0.01em", margin: "0 0 12px", overflowWrap: "anywhere", textShadow: "0 1px 12px rgba(4, 10, 26, 0.5)" }}>
        {invitationHeadline(inviter, gift)}
      </h1>
      <p style={{ margin: "0 0 26px", fontSize: 18, lineHeight: 1.45, opacity: 0.92, textShadow: "0 1px 8px rgba(4, 10, 26, 0.5)" }}>
        {TAGLINE}. {filled ? "Your invite code is already in the box." : `Type the invite code ${inviter} sent you.`}
      </p>
    </>
  );
}

const CSS = `
.invite-page { position: fixed; inset: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; }
.invite-scene {
  position: fixed; inset: 0; z-index: 0;
  background:
    linear-gradient(to right, rgba(6, 12, 30, 0.86) 0%, rgba(6, 12, 30, 0.66) 34%, rgba(6, 12, 30, 0.18) 62%, rgba(6, 12, 30, 0) 80%),
    linear-gradient(to top, rgba(6, 12, 30, 0.55) 0%, rgba(6, 12, 30, 0) 45%),
    url(/og/island-wide.jpg) 70% center / cover no-repeat #0b1424;
}
.invite-column { position: relative; z-index: 1; max-width: 500px; padding: 0 0 48px clamp(0px, 6vw, 88px); }
@media (max-width: 640px) {
  .invite-scene {
    background:
      linear-gradient(to bottom, rgba(6, 12, 30, 0) 0, rgba(6, 12, 30, 0) 24vh, rgba(6, 12, 30, 0.7) 36vh, #060c1e 44vh),
      url(/og/island-wide.jpg) 74% top / auto 46vh no-repeat #060c1e;
  }
  .invite-column { padding: 34vh 0 40px; }
  .invite-column main { margin-top: 0 !important; }
}
`;
