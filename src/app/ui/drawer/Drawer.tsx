"use client";

/**
 * The one solid drawer on the left (proposals/ui-v1, version 2): a narrow
 * navigation column, and beside it the page that is open. On a phone it is a
 * sheet over the lower part of the screen showing the navigation or a page.
 * The parent owns which page is open, the theme, and the Esc and Tab keys.
 */
import Link from "next/link";
import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useRef, useState } from "react";

import type { HoloView } from "../../engine";
import { type Account, type ChatPost, type Docket, type Me, type Site, watchAccount, watchBillHandoff } from "@/net";
import { SIGN_IN_HREF } from "../../claim/links";
import { type DrawerTheme, FONT, Icon, usdFromMicros } from "../kit";
import { type LawEntry, laws } from "./laws";
import { useNotifications } from "./notifications";
import AgentPage from "./pages/AgentPage";
import { StatusMark } from "../StatusMark";
import { StewardFacts } from "../StatusFacts";
import { stewardStatus } from "../status";
import { BuildLabel, PersonIcon, TwinkleIcon, VisitorIcon } from "../chrome/icons";
import { agentsInWords, citizensInWords, visitorsInWords } from "../counts";
import { useCounts, useStatusWorld } from "../useStatusWorld";
import BillingPage from "./pages/BillingPage";
import BuildPage from "./pages/BuildPage";
import ChannelPage from "./pages/ChannelPage";
import MessagesPage from "./pages/MessagesPage";
import CitizensPage from "./pages/CitizensPage";
import ClerksPage from "./pages/ClerksPage";
import DocketPage, { PetitionPage } from "./pages/DocketPage";
import { LawPage, LawsPage } from "./pages/LawPages";
import ProfilePage from "./pages/ProfilePage";
import RecordPage from "./pages/RecordPage";
import RefusalsPage from "./pages/RefusalsPage";
import StewardPage from "./pages/StewardPage";
import { Button, C, LIGHT_TONE, NAV_WIDTH, PAGE_WIDTH, PageHead, TextButton, rim, themeVars } from "./parts";

export type DrawerPage =
  | { kind: "build"; siteId: string }
  | { kind: "steward" }
  | { kind: "agent" }
  | { kind: "channel"; channel: "general"; postId?: ChatPost["id"] }
  | { kind: "messages" }
  | { kind: "law"; file: string }
  | { kind: "laws" }
  | { kind: "clerks" }
  | { kind: "profile" }
  | { kind: "notifications" }
  | { kind: "billing" }
  | { kind: "citizens" }
  /** The builds in the record, or one build in it (its event id), as the inspector opens it. */
  | { kind: "record"; event?: string }
  | { kind: "refusals" }
  | { kind: "docket"; draft?: string }
  | { kind: "petition"; number: number };

interface OpenProps extends DrawerProps {
  notifications: { unread: boolean; content: ReactNode; messagesAvailable: boolean };
}

export interface DrawerProps {
  open: boolean;
  /** Null: navigation only. */
  page: DrawerPage | null;
  onNavigate(page: DrawerPage | null): void;
  onClose(): void;
  /** Null for a visitor. */
  me: Me;
  /** Live sites, already filtered for expiry by the parent. */
  sites: Site[];
  view: HoloView | null;
  /** Chosen by the parent when the drawer opens. */
  theme: DrawerTheme;
  /** Opens the chrome's "Build something" dialog. */
  onOpenBuild(): void;
}

/** Two pages are the same row in the navigation. */
function samePage(a: DrawerPage | null, b: DrawerPage): boolean {
  // A petition's page belongs to the docket's row.
  if (a?.kind === "petition" && b.kind === "docket") return true;
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === "build" && b.kind === "build") return a.siteId === b.siteId;
  if (a.kind === "law" && b.kind === "law") return a.file === b.file;
  return true;
}

function NavRow({ children, current, onClick, icon, title, label }: { children: ReactNode; current: boolean; onClick(): void; icon?: ReactNode; title?: string; label?: string }) {
  return (
    <button
      type="button"
      className="drawer-row"
      aria-current={current ? "page" : undefined}
      aria-label={label}
      title={title}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        width: "100%",
        minHeight: 32,
        padding: "5px 10px",
        border: 0,
        borderRadius: 9,
        color: C.ink,
        font: `${current ? 650 : 500} 14px/1.35 ${FONT}`,
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      {icon ? (
        <span aria-hidden style={{ display: "flex", flex: "none", color: C.muted }}>
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
}

/** What a row opens, at a glance: a conversation, a text to read, a table of figures, keys. */
const ICON = 16;
const chatIcon = (
  <Icon size={ICON}>
    <path d="M4.5 5.5h15v10.5H10l-5.5 4V5.5Z" />
  </Icon>
);
const pageIcon = (
  <Icon size={ICON}>
    <path d="M7 3.5h7l4 4v13H7v-17Z" />
    <path d="M14 3.5v4h4M10 12.5h5M10 16h5" />
  </Icon>
);
const tableIcon = (
  <Icon size={ICON}>
    <path d="M4 5.5h16v13H4v-13ZM4 10h16M10 10v8.5" />
  </Icon>
);
const personIcon = (
  <Icon size={ICON}>
    <circle cx="12" cy="8.5" r="3.5" />
    <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
  </Icon>
);

const peopleIcon = (
  <Icon size={ICON}>
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
    <circle cx="16.5" cy="9.5" r="2.5" />
    <path d="M15.5 14.2c2.4-.3 4.4 1.2 5 4.3" />
  </Icon>
);

/** "Natural law" and "Civil law" inside the code of laws: quieter than a section's heading. */
function NavGroup({ children }: { children: ReactNode }) {
  return <h3 style={{ margin: 0, padding: "9px 10px 2px", font: `600 12px/1.4 ${FONT}`, color: C.muted }}>{children}</h3>;
}

const rowText = { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

function NavSection({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "16px 10px 4px" }}>
      <h2 style={{ margin: 0, font: `700 11px/1.4 ${FONT}`, letterSpacing: "0.07em", textTransform: "uppercase", color: C.muted }}>{children}</h2>
      {action}
    </div>
  );
}

/**
 * The row fixed at the foot of the navigation, as an account row sits at the
 * foot of a sidebar: the citizen's name, which opens Profile, and their
 * balance, which opens Billing. A visitor can join or sign in.
 */
function AccountRow({ page, onNavigate, me }: Pick<DrawerProps, "page" | "onNavigate" | "me">) {
  const [account, setAccount] = useState<Account | undefined>(undefined);
  useEffect(() => (me ? watchAccount(setAccount) : undefined), [me]);
  const shown = me ? account : undefined;
  return (
    <div className="drawer-account" style={{ flex: "none", display: "flex", alignItems: "center", gap: 6, padding: "8px 12px 12px", borderTop: `1px solid ${C.rule}`, background: C.side }}>
      {me ? (
        <>
          <NavRow icon={personIcon} current={samePage(page, { kind: "profile" })} onClick={() => onNavigate({ kind: "profile" })} label="Profile">
            <span style={rowText}>{me.name}</span>
          </NavRow>
          {shown && shown.open ? (
            <button
              type="button"
              className="drawer-row"
              aria-current={samePage(page, { kind: "billing" }) ? "page" : undefined}
              aria-label={`Billing: balance ${usdFromMicros(shown.balanceMicros)}`}
              onClick={() => onNavigate({ kind: "billing" })}
              style={{ flex: "none", minHeight: 32, padding: "5px 10px", border: 0, borderRadius: 9, color: C.ink, font: `650 14px/1.35 ${FONT}`, fontVariantNumeric: "tabular-nums", cursor: "pointer" }}
            >
              {usdFromMicros(shown.balanceMicros)}
            </button>
          ) : (
            <button
              type="button"
              className="drawer-row"
              aria-current={samePage(page, { kind: "billing" }) ? "page" : undefined}
              onClick={() => onNavigate({ kind: "billing" })}
              style={{ flex: "none", minHeight: 32, padding: "5px 10px", border: 0, borderRadius: 9, color: C.ink, font: `600 14px/1.35 ${FONT}`, cursor: "pointer" }}
            >
              Billing
            </button>
          )}
        </>
      ) : (
        <div style={{ flex: 1, minWidth: 0, padding: "2px 10px", font: `400 13px/1.5 ${FONT}`, color: C.muted }}>
          <span style={{ display: "flex", alignItems: "center", gap: 9, font: `600 14px/1.35 ${FONT}`, color: C.ink, marginBottom: 2 }}>
            <span aria-hidden style={{ display: "flex", color: C.muted }}>
              {personIcon}
            </span>
            Visitor
          </span>
          <Link href="/claim" className="drawer-link" style={{ color: C.accent, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 }}>
            Become a citizen
          </Link>.{" "}
          Already a citizen?{" "}
          <Link href={SIGN_IN_HREF} className="drawer-link" style={{ color: C.accent, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 }}>
            Sign in
          </Link>
          .
        </div>
      )}
    </div>
  );
}

function Nav({ page, onNavigate, onClose, onOpenBuild, me, sites, notifications, closeRef }: Pick<OpenProps, "page" | "onNavigate" | "onClose" | "onOpenBuild" | "me" | "sites" | "notifications"> & { closeRef: Ref<HTMLButtonElement> }) {
  const lawRows = (kind: LawEntry["kind"]) =>
    laws()
      .filter((law) => law.kind === kind)
      .map((law) => (
        <NavRow key={law.file} icon={pageIcon} current={samePage(page, { kind: "law", file: law.file })} onClick={() => onNavigate({ kind: "law", file: law.file })} title={law.title}>
          <span style={rowText}>{law.title}</span>
        </NavRow>
      ));
  return (
    <nav aria-label="Holo" className="drawer-nav" style={{ width: NAV_WIDTH, overflowY: "hidden", background: C.side, borderRight: page ? `1px solid ${C.rule}` : 0 }}>
      <div className="drawer-scroll" style={{ flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column", padding: "16px 12px 14px" }}>
        <div style={{ display: "flex", alignItems: "center", padding: "0 4px 2px 10px", minHeight: 32 }}>
          <span style={{ flex: 1, font: `700 16px/1.2 ${FONT}`, color: C.ink }}>Holo</span>
          <button
            ref={closeRef}
            type="button"
            className="drawer-btn"
            aria-label="Close"
            onClick={onClose}
            style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 30, height: 30, padding: 0, border: 0, borderRadius: 8, color: C.ink, cursor: "pointer" }}
          >
            <Icon size={18}>
              <path d="M6 6l12 12M18 6 6 18" />
            </Icon>
          </button>
        </div>

        {me && (
          <NavRow current={page?.kind === "notifications"} onClick={() => onNavigate({ kind: "notifications" })}
            icon={<Icon size={16}><path d="M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 20a2 2 0 0 0 4 0" /></Icon>}>
            Notifications
            {notifications.unread && <strong style={{ color: C.accent, marginLeft: "auto", fontSize: 12 }}>Unread</strong>}
          </NavRow>
        )}
        <NavSection
          action={
            <Button onClick={() => onOpenBuild()} style={{ minHeight: 24, padding: "0 9px", gap: 4, fontSize: 12.5 }}>
              <BuildLabel size={13} />
            </Button>
          }
        >
          Builds
        </NavSection>
        {sites.length === 0 ? (
          <p style={{ margin: 0, padding: "4px 10px", font: `400 13px/1.45 ${FONT}`, color: C.muted }}>
            Nothing is being built right now.
          </p>
        ) : (
          sites.map((s) => (
            <NavRow key={s.id} current={samePage(page, { kind: "build", siteId: s.id })} onClick={() => onNavigate({ kind: "build", siteId: s.id })} title={s.title}>
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", flex: "none", background: "#2fb866", boxShadow: "0 0 0 3px rgba(47,184,102,.22)" }} />
              <span style={rowText}>{s.title}</span>
            </NavRow>
          ))
        )}

        <NavRow icon={pageIcon} current={samePage(page, { kind: "record" })} onClick={() => onNavigate({ kind: "record" })}>
          <span style={rowText}>Recent builds</span>
        </NavRow>
        <NavRow icon={pageIcon} current={page?.kind === "refusals"} onClick={() => onNavigate({ kind: "refusals" })}>
          <span style={rowText}>Recent refusals</span>
        </NavRow>

        <NavSection>Community</NavSection>
        <StewardLine onNavigate={onNavigate} />
        <NavRow icon={chatIcon} current={samePage(page, { kind: "steward" })} onClick={() => onNavigate({ kind: "steward" })}>
          <span style={rowText}>Talk with the steward</span>
        </NavRow>
        <NavRow icon={chatIcon} current={samePage(page, { kind: "channel", channel: "general" })} onClick={() => onNavigate({ kind: "channel", channel: "general" })}>
          <span style={rowText}>#general</span>
        </NavRow>
        {me && notifications.messagesAvailable ? (
          <NavRow icon={chatIcon} current={page?.kind === "messages"} onClick={() => onNavigate({ kind: "messages" })}>
            <span style={rowText}>Messages</span>
          </NavRow>
        ) : null}
        <NavRow icon={tableIcon} current={samePage(page, { kind: "clerks" })} onClick={() => onNavigate({ kind: "clerks" })}>
          <span style={rowText}>The steward&apos;s clerks</span>
        </NavRow>
        <CitizensRow current={samePage(page, { kind: "citizens" })} onClick={() => onNavigate({ kind: "citizens" })} />

        <NavSection>Petitions</NavSection>
        <NavRow icon={pageIcon} current={samePage(page, { kind: "docket" })} onClick={() => onNavigate({ kind: "docket" })}>
          <span style={rowText}>Docket</span>
        </NavRow>
        {me?.role === "sovereign" ? <BillHandoff onNavigate={onNavigate} /> : null}

        <NavSection>Code of Laws</NavSection>
        {lawRows("charter")}
        <p style={{ margin: 0, padding: "0 10px 2px 35px", font: `400 11.5px/1.35 ${FONT}`, color: C.muted }}>Only the sovereign changes it.</p>
        <NavGroup>Natural law</NavGroup>
        {lawRows("natural")}
        <NavGroup>Civil law</NavGroup>
        {lawRows("civil")}
      </div>
      <AccountRow page={page} onNavigate={onNavigate} me={me} />
    </nav>
  );
}

function BillHandoff({ onNavigate }: { onNavigate(page: DrawerPage): void }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [result, setResult] = useState<Docket | "error">();
  useEffect(() => watchBillHandoff(cursor, setResult, () => setResult("error")), [cursor]);

  function move(to: string | null) {
    setResult(undefined);
    setCursor(to);
  }

  if (result && result !== "error" && !result.page.length && result.isDone && cursor === null) return null;
  return (
    <section aria-label="Bill handoff" style={{ padding: "4px 10px 6px 35px", color: C.muted, font: `400 13px/1.45 ${FONT}` }}>
      <strong>Bill handoff</strong>
      {result === "error" ? <div role="alert">Could not load petitions.</div> : !result ? <div>Loading…</div> : (
        <>
          {result.page.length ? <div>Drafting may already be in progress. Check dispatch before intervening.</div> : <div>None on this page.</div>}
          {result.page.map((p) => (
            <div key={p.number}>
              <TextButton onClick={() => onNavigate({ kind: "petition", number: p.number })}>Petition {p.number}</TextButton>
              {" · "}{("handoff" in p && p.handoff === "follow_up") ? "Follow-up" : "No bill yet"}
            </div>
          ))}
          {!result.isDone ? <div><TextButton onClick={() => move(result.continueCursor)}>Next page</TextButton></div> : null}
        </>
      )}
      {cursor !== null ? <TextButton onClick={() => move(null)}>Back to first</TextButton> : null}
    </section>
  );
}

/** The Citizens row shows the pill's three counts. */
function CitizensRow({ current, onClick }: { current: boolean; onClick(): void }) {
  const counts = useCounts();
  const label = counts.citizens === null ? "Citizens" : `Citizens: ${citizensInWords(counts.citizens)}, ${visitorsInWords(counts.visitors)}, ${agentsInWords(counts.agents)}`;
  return (
    <NavRow icon={peopleIcon} current={current} onClick={onClick} label={label}>
      <span style={rowText}>Citizens</span>
      {counts.citizens !== null ? (
        <span aria-hidden style={{ flex: "none", display: "flex", alignItems: "center", gap: "0.25em", font: `500 12.5px/1.3 ${FONT}`, color: C.muted, fontVariantNumeric: "tabular-nums" }}>
          <PersonIcon size={13} />
          {counts.citizens.toLocaleString("en-US")}
          <span style={{ marginLeft: "0.5em", display: "flex" }}>
            <VisitorIcon size={13} />
          </span>
          {counts.visitors.toLocaleString("en-US")}
          <span style={{ marginLeft: "0.5em", display: "flex" }}>
            <TwinkleIcon size={13} />
          </span>
          {counts.agents.toLocaleString("en-US")}
        </span>
      ) : null}
    </NavRow>
  );
}

/**
 * The steward's status on a line of its own, above "Talk with the steward",
 * in its five states. A ruling or a bill under review links to the docket.
 * The row opens in place to the steward's card: its desk and the month's
 * spending. What people say to the steward never changes this line.
 */
function StewardLine({ onNavigate }: { onNavigate(page: DrawerPage): void }) {
  const world = useStatusWorld();
  const [open, setOpen] = useState(false);
  if (!world.sky) return null;
  const status = stewardStatus(world.sky);
  const openPetition = (number: number) => onNavigate({ kind: "petition", number });
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", minHeight: 32, borderRadius: 9 }}>
        <button
          type="button"
          className="drawer-row"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          style={{ display: "flex", alignItems: "center", gap: 9, flex: "1 0 100%", minHeight: 32, padding: "5px 4px 5px 10px", border: 0, borderRadius: 9, color: C.ink, font: `500 14px/1.35 ${FONT}`, textAlign: "left", cursor: "pointer" }}
        >
          <span style={{ display: "flex", justifyContent: "center", width: 16, flex: "none", fontSize: 16 }}>
            <StatusMark kind={status.kind} label={status.words.toLowerCase()} />
          </span>
          {status.words}
        </button>
        {status.petition !== null ? (
          <span style={{ margin: "0 0 4px 35px" }}>
            <TextButton onClick={() => openPetition(status.petition!)}>{status.desk === "petition" ? `Petition ${status.petition}` : `Bill for petition ${status.petition}`}</TextButton>
          </span>
        ) : null}
      </div>
      {open ? (
        <div style={{ margin: "2px 0 4px", padding: "10px 12px", borderRadius: 10, background: C.wash, color: C.ink, font: `400 13.5px/1.5 ${FONT}` }}>
          <StewardFacts world={world} tone={LIGHT_TONE} actions={{ openPetition }} header={false} />
        </div>
      ) : null}
    </>
  );
}

function BackButton({ onBack }: { onBack(): void }) {
  return (
    <button
      type="button"
      className="drawer-back drawer-link"
      onClick={onBack}
      style={{ alignItems: "center", gap: 4, margin: "0 0 12px -2px", padding: "4px 2px", border: 0, background: "none", color: C.accent, font: `600 14px/1.2 ${FONT}`, cursor: "pointer" }}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M15 5l-7 7 7 7" />
      </svg>
      Back
    </button>
  );
}

function PageBody({ page, props }: { page: DrawerPage; props: OpenProps }) {
  switch (page.kind) {
    case "build":
      return <BuildPage siteId={page.siteId} sites={props.sites} view={props.view} onClose={props.onClose} />;
    case "steward":
      return null;
    case "agent":
      return <AgentPage />;
    case "laws":
      return <LawsPage onNavigate={props.onNavigate} />;
    case "law":
      return <LawPage file={page.file} />;
    case "clerks":
      return <ClerksPage />;
    case "profile":
      return <ProfilePage me={props.me} onSignedOut={() => props.onNavigate(null)} />;
    case "notifications":
      return props.me ? (
        <div key={props.me.id}>
          <PageHead kicker={props.me.name} title="Notifications" />
          {props.notifications.content}
        </div>
      ) : <p>Sign in to see notifications.</p>;
    case "billing":
      return <BillingPage me={props.me} onNavigate={props.onNavigate} />;
    case "messages":
      return props.me ? <MessagesPage key={props.me.id} account={props.me.id} name={props.me.name} /> : null;
    case "citizens":
      return <CitizensPage me={props.me} sites={props.sites} view={props.view} onClose={props.onClose} />;
    case "refusals":
      return <RefusalsPage onNavigate={props.onNavigate} />;
    case "record":
      return <RecordPage me={props.me} event={page.event} view={props.view} onNavigate={props.onNavigate} onClose={props.onClose} />;
    case "docket":
      return <DocketPage me={props.me} draft={page.draft} onNavigate={props.onNavigate} />;
    case "petition":
      return <PetitionPage number={page.number} me={props.me} onNavigate={props.onNavigate} />;
    case "channel":
      return null;
  }
}

/** A key for the page, so a new page starts with fresh state and at its top. */
function pageKey(page: DrawerPage): string {
  if (page.kind === "petition") return `petition:${page.number}`;
  if (page.kind === "record" && page.event) return `record:${page.event}`;
  return page.kind === "build" ? `build:${page.siteId}` : page.kind === "law" ? `law:${page.file}` : page.kind;
}

/** Keys typed into a field belong to the field, not the walker; Esc and Tab still reach the parent. */
function keepTypingInFields(e: KeyboardEvent<HTMLDivElement>) {
  const t = e.target as HTMLElement;
  if (e.key === "Escape" || e.key === "Tab") return;
  if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") e.stopPropagation();
}

export default function Drawer(props: DrawerProps) {
  const notifications = useNotifications(props.open ? props.me : null, props.onNavigate);
  return props.open ? <OpenDrawer {...props} notifications={notifications} /> : null;
}

function OpenDrawer(props: OpenProps) {
  const { page, theme, onNavigate } = props;
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  const backTo: DrawerPage | null = page?.kind === "petition" ? { kind: "docket" }
    : page?.kind === "channel" && page.postId && props.me ? { kind: "notifications" } : null;
  const back = <BackButton onBack={() => onNavigate(backTo)} />;

  return (
    <div
      role="dialog"
      aria-label="Holo"
      className="drawer-root"
      data-page={page ? "1" : "0"}
      data-theme={theme.name}
      onKeyDown={keepTypingInFields}
      style={{ ...themeVars(theme), boxShadow: rim(theme), colorScheme: theme.name }}
    >
      <div className="drawer-grabber" aria-hidden style={{ flex: "none", width: 40, height: 5, borderRadius: 3, margin: "8px auto 2px", background: `color-mix(in srgb, ${C.ink} 22%, transparent)` }} />
      <Nav page={page} onNavigate={onNavigate} onClose={props.onClose} onOpenBuild={props.onOpenBuild} me={props.me} sites={props.sites} notifications={props.notifications} closeRef={closeRef} />
      {page ? (
        <section aria-label="Page" className="drawer-page" style={{ width: PAGE_WIDTH, display: "flex", flexDirection: "column", minHeight: 0, background: C.paper }}>
          {page.kind === "channel" ? (
            <ChannelPage key={page.postId ?? "channel"} me={props.me} back={back} postId={page.postId} />
          ) : page.kind === "steward" ? (
            <StewardPage key="steward" me={props.me} onNavigate={props.onNavigate} back={back} />
          ) : (
            <div key={pageKey(page)} className="drawer-scroll" style={{ flex: "1 1 auto", minHeight: 0, padding: "22px 28px 32px" }}>
              {back}
              <PageBody page={page} props={props} />
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
