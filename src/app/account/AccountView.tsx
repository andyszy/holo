"use client";

/**
 * /account: where Stripe sends people back after paying, changing their card
 * or leaving its portal. It shows the drawer's Billing page on a page of its
 * own, with the way back to the island.
 */
import Link from "next/link";
import { useEffect, useState } from "react";

import { type Me, watchMe } from "@/net";
import { FONT, LIGHT } from "../ui/kit";
import { Billing } from "../ui/drawer/pages/BillingPage";
import Invites from "../ui/drawer/pages/Invites";
import { C, PageHead, Panel, body, link, themeVars } from "../ui/drawer/parts";

export default function AccountView() {
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [returned, setReturned] = useState<string | null>(null);
  useEffect(
    () =>
      watchMe((m) => {
        setMe(m);
        setReturned(new URLSearchParams(window.location.search).get("paid"));
      }),
    [],
  );

  return (
    <div className="holo-page" style={{ ...themeVars(LIGHT), colorScheme: "light", background: C.paper, color: C.ink, font: `400 15px/1.55 ${FONT}` }}>
      <main style={{ maxWidth: 520, margin: "0 auto", padding: "8vh 24px 48px" }}>
        {me === undefined ? null : me === null ? (
          <>
            <PageHead kicker="Holo" title="Billing" />
            <p style={body}>
              Billing belongs to citizens. Holo is by invite only.{" "}
              <Link href="/claim" style={link}>
                Enter invite code
              </Link>
            </p>
          </>
        ) : (
          <>
            <PageHead kicker={me.name} title="Billing" />
            {returned === "invite" ? (
              <>
                <Panel role="status" style={{ marginBottom: 16 }}>
                  Thank you. Your invitation&apos;s code can be shown here as soon as Stripe confirms the payment.
                </Panel>
                <Invites />
              </>
            ) : returned ? (
              <Panel role="status" style={{ marginBottom: 16 }}>
                Thank you. Your payment shows up here as soon as Stripe confirms it.
              </Panel>
            ) : null}
            <Billing />
          </>
        )}
        <p style={{ ...body, marginTop: 32 }}>
          <Link href="/" style={link}>
            Go to the island
          </Link>
        </p>
      </main>
    </div>
  );
}
