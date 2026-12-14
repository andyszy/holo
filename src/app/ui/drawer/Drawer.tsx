"use client";

/**
 * The one solid drawer on the left (proposals/ui-v1, version 2): a narrow
 * navigation column, and beside it the page that is open. On a phone it is a
 * sheet over the lower part of the screen showing the navigation or a page.
 * The parent owns which page is open, the theme, and the Esc and Tab keys.
 */
import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useRef, useState } from "react";

import type { HoloView } from "../../engine";
import { type Me, type Site, watchPopulation } from "@/net";
import { type DrawerTheme, FONT, Icon } from "../kit";
import { type LawEntry, laws } from "./laws";
import BuildPage from "./pages/BuildPage";
import ChannelPage from "./pages/ChannelPage";
import CitizensPage from "./pages/CitizensPage";
import ClerksPage from "./pages/ClerksPage";
import DocketPage, { PetitionPage } from "./pages/DocketPage";
import { LawPage, LawsPage } from "./pages/LawPages";
import RecordPage from "./pages/RecordPage";
import StewardPage from "./pages/StewardPage";
import TokensPage from "./pages/TokensPage";
import { C, NAV_WIDTH, PAGE_WIDTH, TextButton, rim, themeVars } from "./parts";

export type DrawerPage =
  | { kind: "build"; siteId: string }
  | { kind: "steward" }
  | { kind: "channel"; channel: "general" }
  | { kind: "law"; file: string }
  | { kind: "laws" }
  | { kind: "clerks" }
  | { kind: "tokens" }
  | { kind: "citizens" }
  | { kind: "record" }
  | { kind: "docket"; draft?: string }
  | { kind: "petition"; number: number };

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

function NavRow({ children, current, onClick, icon, title }: { children: ReactNode; current: boolean; onClick(): void; icon?: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      className="drawer-row"
      aria-current={current ? "page" : undefined}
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
const keyIcon = (
  <Icon size={ICON}>
    <circle cx="8" cy="15.5" r="3.5" />
    <path d="M10.6 13 19 4.5M15.5 8l2.5 2.5" />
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

function NavSection({ children }: { children: ReactNode }) {
  return <h2 style={{ margin: 0, padding: "16px 10px 4px", font: `700 11px/1.4 ${FONT}`, letterSpacing: "0.07em", textTransform: "uppercase", color: C.muted }}>{children}</h2>;
}

function Population() {
  const [population, setPopulation] = useState<number | null>(null);
  useEffect(() => watchPopulation(setPopulation), []);
  return population === null ? null : (
    <>
      <span aria-hidden> · </span>
      <span style={{ color: C.muted, fontWeight: 500 }}>Population: {population.toLocaleString("en-US")}</span>
    </>
  );
}

function Nav({ page, onNavigate, onClose, onOpenBuild, me, sites, closeRef }: Pick<DrawerProps, "page" | "onNavigate" | "onClose" | "onOpenBuild" | "me" | "sites"> & { closeRef: Ref<HTMLButtonElement> }) {
  const lawRows = (kind: LawEntry["kind"]) =>
    laws()
      .filter((law) => law.kind === kind)
      .map((law) => (
        <NavRow key={law.file} icon={pageIcon} current={samePage(page, { kind: "law", file: law.file })} onClick={() => onNavigate({ kind: "law", file: law.file })} title={law.title}>
          <span style={rowText}>{law.title}</span>
        </NavRow>
      ));
  return (
    <nav aria-label="Holo" className="drawer-nav" style={{ width: NAV_WIDTH, flex: "none", padding: "16px 12px 14px", background: C.side, borderRight: page ? `1px solid ${C.rule}` : 0 }}>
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

      <NavSection>Builds</NavSection>
      {sites.length === 0 ? (
        <p style={{ margin: 0, padding: "4px 10px", font: `400 13px/1.45 ${FONT}`, color: C.muted }}>
          Nothing is being built right now.{" "}
          <TextButton onClick={onOpenBuild}>Build something</TextButton>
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
        <span style={rowText}>Builds in the record</span>
      </NavRow>

      <NavSection>Steward</NavSection>
      <NavRow icon={chatIcon} current={samePage(page, { kind: "steward" })} onClick={() => onNavigate({ kind: "steward" })}>
        <span style={rowText}>The steward</span>
      </NavRow>

      <NavSection>Channels</NavSection>
      <NavRow icon={chatIcon} current={samePage(page, { kind: "channel", channel: "general" })} onClick={() => onNavigate({ kind: "channel", channel: "general" })}>
        <span style={rowText}>#general</span>
      </NavRow>

      <NavSection>Petitions</NavSection>
      <NavRow icon={pageIcon} current={samePage(page, { kind: "docket" })} onClick={() => onNavigate({ kind: "docket" })}>
        <span style={rowText}>Docket</span>
      </NavRow>

      <NavSection>Holo code of laws</NavSection>
      {lawRows("charter")}
      <p style={{ margin: 0, padding: "0 10px 2px 35px", font: `400 11.5px/1.35 ${FONT}`, color: C.muted }}>Only the sovereign changes it.</p>
      <NavGroup>Natural law</NavGroup>
      {lawRows("natural")}
      <NavGroup>Civil law</NavGroup>
      {lawRows("civil")}

      <NavSection>Holo</NavSection>
      <NavRow icon={tableIcon} current={samePage(page, { kind: "clerks" })} onClick={() => onNavigate({ kind: "clerks" })}>
        <span style={rowText}>The steward&apos;s clerks</span>
      </NavRow>
      <NavRow icon={keyIcon} current={samePage(page, { kind: "tokens" })} onClick={() => onNavigate({ kind: "tokens" })}>
        <span style={rowText}>Tokens and keys</span>
      </NavRow>
      <NavRow icon={peopleIcon} current={samePage(page, { kind: "citizens" })} onClick={() => onNavigate({ kind: "citizens" })}>
        <span style={rowText}>Citizens</span>
      </NavRow>

      <div style={{ flex: 1, minHeight: 16 }} />
      <p style={{ margin: 0, padding: "10px 10px 0", borderTop: `1px solid ${C.rule}`, font: `600 12.5px/1.45 ${FONT}`, color: C.ink }}>
        {me ? me.name : "Visitor"}
        <Population />
      </p>
    </nav>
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

function PageBody({ page, props }: { page: DrawerPage; props: DrawerProps }) {
  switch (page.kind) {
    case "build":
      return <BuildPage siteId={page.siteId} sites={props.sites} view={props.view} onClose={props.onClose} />;
    case "steward":
      return <StewardPage me={props.me} onNavigate={props.onNavigate} />;
    case "laws":
      return <LawsPage onNavigate={props.onNavigate} />;
    case "law":
      return <LawPage file={page.file} />;
    case "clerks":
      return <ClerksPage />;
    case "tokens":
      return <TokensPage me={props.me} />;
    case "citizens":
      return <CitizensPage />;
    case "record":
      return <RecordPage me={props.me} />;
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
  return page.kind === "build" ? `build:${page.siteId}` : page.kind === "law" ? `law:${page.file}` : page.kind;
}

/** Keys typed into a field belong to the field, not the walker; Esc and Tab still reach the parent. */
function keepTypingInFields(e: KeyboardEvent<HTMLDivElement>) {
  const t = e.target as HTMLElement;
  if (e.key === "Escape" || e.key === "Tab") return;
  if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") e.stopPropagation();
}

export default function Drawer(props: DrawerProps) {
  if (!props.open) return null;
  return <OpenDrawer {...props} />;
}

function OpenDrawer(props: DrawerProps) {
  const { page, theme, onNavigate } = props;
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  // From a petition, back goes to the docket it was opened from.
  const backTo: DrawerPage | null = page?.kind === "petition" ? { kind: "docket" } : null;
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
      <Nav page={page} onNavigate={onNavigate} onClose={props.onClose} onOpenBuild={props.onOpenBuild} me={props.me} sites={props.sites} closeRef={closeRef} />
      {page ? (
        <section aria-label="Page" className="drawer-page" style={{ width: PAGE_WIDTH, flex: "none", display: "flex", flexDirection: "column", minHeight: 0, background: C.paper }}>
          {page.kind === "channel" ? (
            <ChannelPage key="channel" me={props.me} back={back} />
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
