"use client";

/**
 * The citizen's money (LAWS/civil/money.md): the building balance and the
 * packs that add to it, dues, the card that pays them, and every transaction.
 * Payments happen on Stripe's own pages; the standalone /account page, where
 * Stripe sends people back, shows this same page.
 */
import Link from "next/link";
import { useEffect, useState } from "react";

import {
  type Account,
  type Me,
  type PaymentMethod,
  type Transactions,
  readPaymentMethod,
  startCardPortal,
  startDuesCheckout,
  startTokenCheckout,
  watchAccount,
  watchTransactions,
} from "@/net";
import { FONT, plainError, shortDate, usdFromCents, usdFromMicros } from "../../kit";
import { Button, C, Empty, ErrorLine, PageHead, Panel, Section, body, pillLink, small } from "../parts";
import { useNow } from "../useNow";
import { cardLine, rowLabel, signedUsd } from "./transactions";

/** Rows shown at first, and how many more each "Show more" adds. */
const PAGE = 25;

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

function Balance({ account }: { account: NonNullable<Account> }) {
  const now = useNow(60_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pay(label: string, start: () => Promise<void>) {
    setError(null);
    setBusy(label);
    try {
      await start();
    } catch (e) {
      setError(plainError(e));
      setBusy(null);
    }
  }

  const { dues } = account;
  const duesPaid = dues.paidThrough !== null && dues.paidThrough > now && dues.lapsedAt === null;
  const surchargePct = Math.round(account.tokenSurcharge * 100);

  return (
    <>
      {!account.open ? (
        <Panel role="status" style={{ marginBottom: 16 }}>
          Payments are not open yet.
        </Panel>
      ) : account.mode === "sandbox" ? (
        <Panel style={{ marginBottom: 16 }}>Test mode: these payments use Stripe&apos;s sandbox, and no real money moves.</Panel>
      ) : null}

      <Section first>Balance</Section>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <span style={{ font: `700 32px/1.1 ${FONT}`, fontVariantNumeric: "tabular-nums", color: C.ink }}>{usdFromMicros(account.balanceMicros)}</span>
        <span style={{ ...small }}>for the built-in agent</span>
      </div>
      <p style={{ ...small, marginTop: 10 }}>
        This is how much the AI models that build for you can charge before you need more. It is counted in dollars of what the model provider charges. A pack costs that
        amount plus a {surchargePct}% surcharge, which goes to the world&apos;s treasury and reserve.
      </p>
      {account.open ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
          {account.packsUsd.map((p) => (
            <Button key={p} disabled={busy !== null} onClick={() => void pay(`pack-${p}`, () => startTokenCheckout(p))}>
              {busy === `pack-${p}` ? "Opening Stripe…" : `Add $${p}`}
            </Button>
          ))}
        </div>
      ) : null}
      <p style={{ ...small, marginTop: 12 }}>The built-in agent opens later. Until then, building runs on your own agent and costs nothing here.</p>

      <Section>Dues</Section>
      <p style={{ ...body, fontSize: 14.5, marginBottom: 0 }}>
        Dues are {usdFromCents(dues.usdPerMonth * 100)} a month.{" "}
        {duesPaid ? `Yours are paid through ${day(dues.paidThrough!)}.` : dues.lapsedAt !== null ? `Your dues lapsed on ${day(dues.lapsedAt)}.` : "You haven't paid dues yet."}
      </p>
      {!duesPaid && account.open ? (
        <>
          <div style={{ marginTop: 12 }}>
            <Button disabled={busy !== null} onClick={() => void pay("dues", startDuesCheckout)}>
              {busy === "dues" ? "Opening Stripe…" : "Pay dues"}
            </Button>
          </div>
          <p style={{ ...small, marginTop: 8 }}>Have a friends-and-family code? Enter it on Stripe&apos;s page.</p>
        </>
      ) : null}

      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </>
  );
}

/** The card that pays dues, read from Stripe when the page opens. */
function Card() {
  const [card, setCard] = useState<PaymentMethod | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    readPaymentMethod().then(
      (c) => live && setCard(c),
      (e: unknown) => live && setError(plainError(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  if (card && !card.open) return null;
  return (
    <>
      <Section>Payment method</Section>
      {card === undefined ? (
        error ? null : <p style={{ ...small, margin: 0 }}>Asking Stripe…</p>
      ) : (
        <p style={{ ...body, fontSize: 14.5, margin: 0 }}>{card.card ? cardLine(card.card) : "You have no card saved with Holo."}</p>
      )}
      {card?.canChange ? (
        <div style={{ marginTop: 12 }}>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              startCardPortal().catch((e: unknown) => {
                setError(plainError(e));
                setBusy(false);
              });
            }}
          >
            {busy ? "Opening Stripe…" : "Change card or cancel dues"}
          </Button>
          <p style={{ ...small, marginTop: 10 }}>Both happen on Stripe&apos;s page. Cancelled dues run to the end of the month you have paid for.</p>
        </div>
      ) : null}
      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </>
  );
}

function TransactionList() {
  const [limit, setLimit] = useState(PAGE);
  const [list, setList] = useState<Transactions | undefined>(undefined);
  // Asking for more keeps the rows already shown until the longer list arrives.
  useEffect(() => watchTransactions(limit, setList), [limit]);

  if (list === undefined) return null;
  if (list === null) return null;
  return (
    <>
      <Section>Transactions</Section>
      {list.rows.length === 0 ? (
        <Empty>Nothing yet.</Empty>
      ) : (
        <ul aria-label="Transactions" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {list.rows.map((row) => (
            <li key={row.id} style={{ display: "flex", gap: 12, alignItems: "baseline", padding: "9px 0", borderTop: `1px solid ${C.rule}`, font: `400 14px/1.45 ${FONT}`, color: C.ink }}>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                {rowLabel(row)}
                <span style={{ display: "block", color: C.muted, fontSize: 12.5 }}>{shortDate(row.at)}</span>
              </span>
              <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", textAlign: "right" }}>{signedUsd(row.micros)}</span>
            </li>
          ))}
        </ul>
      )}
      {list.more ? (
        <div style={{ marginTop: 12 }}>
          <Button onClick={() => setLimit((n) => n + PAGE)}>Show more</Button>
        </div>
      ) : null}
    </>
  );
}

/** The Billing page's body, for the drawer and for /account. */
export function Billing() {
  const [account, setAccount] = useState<Account | undefined>(undefined);
  useEffect(() => watchAccount(setAccount), []);
  if (account === undefined) return null;
  if (account === null) return <Empty>Your account could not be read. Try again in a moment.</Empty>;
  return (
    <>
      <Balance account={account} />
      {account.open ? <Card /> : null}
      <TransactionList />
      {account.setAsideCount ? (
        <Panel role="status" style={{ marginTop: 14 }}>
          {account.setAsideCount === 1 ? "One payment arrived" : `${account.setAsideCount} payments arrived`} that could not be recorded. They are set aside: see
          payments:setAsideEvents.
        </Panel>
      ) : null}
    </>
  );
}

export default function BillingPage({ me }: { me: Me }) {
  if (!me) {
    return (
      <>
        <PageHead kicker="Holo" title="Billing" />
        <p style={body}>Billing belongs to citizens. Holo is by invite only.</p>
        <Link href="/claim" className="drawer-btn" style={{ ...pillLink, marginTop: 6 }}>
          Enter invite code
        </Link>
      </>
    );
  }
  return (
    <>
      <PageHead kicker={me.name} title="Billing" />
      <Billing />
    </>
  );
}
