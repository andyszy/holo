/**
 * The drawer's small shared pieces: the colours as CSS variables (set from the
 * theme on the drawer's root), its type scale, pill buttons, quiet panels and
 * tables. Every page builds from these so the drawer reads as one thing.
 */
import Link from "next/link";
import { createContext, useContext, type CSSProperties, type ReactNode } from "react";

import { type DrawerTheme, FONT, MONO } from "../kit";
import { MARK_LIGHT } from "../StatusMark";

/** The theme's colours, as the custom properties the drawer's CSS reads. */
export function themeVars(theme: DrawerTheme): CSSProperties {
  return {
    "--d-paper": theme.paper,
    "--d-side": theme.side,
    "--d-ink": theme.ink,
    "--d-muted": theme.muted,
    "--d-rule": theme.rule,
    "--d-wash": theme.wash,
    "--d-accent": theme.accent,
    "--d-on-accent": theme.onAccent,
    "--d-warn": theme.warn,
    // The status marks (src/app/ui/StatusMark.tsx): darker on the light drawer so each reaches 3:1; today's on the dark one.
    ...(theme.name === "light" ? { "--holo-mark-green": MARK_LIGHT.green, "--holo-mark-grey": MARK_LIGHT.grey, "--holo-mark-amber": MARK_LIGHT.amber } : {}),
  } as CSSProperties;
}

/** A thick pane of the chrome's glass: a thin bright rim and a soft shadow. */
export function rim(theme: DrawerTheme): string {
  return theme.name === "light"
    ? "inset 0 1px 0 rgba(255,255,255,.9), inset -1px 0 0 rgba(255,255,255,.6), 0 1px 2px rgba(0,0,0,.16), 0 18px 50px rgba(0,0,0,.26)"
    : "inset 0 1px 0 rgba(255,255,255,.22), inset -1px 0 0 rgba(255,255,255,.14), 0 1px 2px rgba(0,0,0,.3), 0 18px 50px rgba(0,0,0,.42)";
}

export const C = {
  paper: "var(--d-paper)",
  side: "var(--d-side)",
  ink: "var(--d-ink)",
  muted: "var(--d-muted)",
  rule: "var(--d-rule)",
  wash: "var(--d-wash)",
  accent: "var(--d-accent)",
  onAccent: "var(--d-on-accent)",
  warn: "var(--d-warn)",
};

/** The status facts' colours on the drawer (src/app/ui/StatusFacts.tsx), in either theme. */
export const LIGHT_TONE = { button: "drawer" as const, muted: C.muted, link: C.accent, track: C.rule, fill: C.ink };

export const NAV_WIDTH = 232;
export const PAGE_WIDTH = 428;

/** The small uppercase label over a page or a section, as the mockups' `.lab`. */
export const label: CSSProperties = {
  margin: 0,
  font: `700 11.5px/1.4 ${FONT}`,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: C.muted,
};

export const heading: CSSProperties = { margin: "6px 0 0", font: `700 22px/1.25 ${FONT}`, letterSpacing: "-0.005em", color: C.ink };
export const body: CSSProperties = { margin: "0 0 12px", font: `400 15px/1.55 ${FONT}`, color: C.ink };
export const small: CSSProperties = { margin: 0, font: `400 13.5px/1.5 ${FONT}`, color: C.muted };
export const mono: CSSProperties = { fontFamily: MONO, fontSize: "0.88em" };
export const tabular: CSSProperties = { fontVariantNumeric: "tabular-nums" };

export function Label({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <p style={{ ...label, ...style }}>{children}</p>;
}

/** A section heading inside a page: the small label, with room above it. */
export function Section({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return <h2 style={{ ...label, margin: first ? "0 0 8px" : "28px 0 8px" }}>{children}</h2>;
}

/** The page's top: its label and heading. */
export function PageHead({ kicker, title, aside }: { kicker: ReactNode; title: ReactNode; aside?: ReactNode }) {
  return (
    <header style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <Label style={{ flex: 1 }}>{kicker}</Label>
        {aside}
      </div>
      <h1 style={heading}>{title}</h1>
    </header>
  );
}

const pill: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
  minHeight: 36,
  padding: "0 16px",
  borderRadius: 999,
  border: `1px solid color-mix(in srgb, ${C.ink} 30%, transparent)`,
  color: C.ink,
  font: `600 14px/1 ${FONT}`,
  whiteSpace: "nowrap",
  cursor: "pointer",
  textDecoration: "none",
};

const solid: CSSProperties = { ...pill, borderColor: C.accent, color: C.onAccent };

export function Button({
  children,
  onClick,
  primary = false,
  disabled = false,
  type = "button",
  style,
}: {
  children: ReactNode;
  onClick?: () => void;
  primary?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
  style?: CSSProperties;
}) {
  return (
    <button type={type} className={primary ? "drawer-btn drawer-btn-solid" : "drawer-btn"} style={{ ...(primary ? solid : pill), ...style }} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** A link styled as an outlined pill. */
export const pillLink: CSSProperties = pill;

/** Opens the waitlist form. The drawer provides it; outside the drawer there is none. */
export const WaitlistContext = createContext<(() => void) | null>(null);

/** A visitor's two ways in, side by side: an invite code, or the waitlist. */
export function JoinButtons({ style }: { style?: CSSProperties }) {
  const openWaitlist = useContext(WaitlistContext);
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 8, ...style }}>
      <Link href="/claim" className="drawer-btn" style={pillLink}>
        Enter invite code
      </Link>
      {openWaitlist ? <Button onClick={openWaitlist}>Join the waitlist</Button> : null}
    </span>
  );
}

/** A small action: a quiet outline button in the drawer's colours. Every standalone action is one. */
export function TextButton({ children, onClick, tone = "accent", disabled = false }: { children: ReactNode; onClick: () => void; tone?: "accent" | "warn" | "muted"; disabled?: boolean }) {
  const color = tone === "warn" ? C.warn : tone === "muted" ? C.muted : C.ink;
  return (
    <button
      type="button"
      className="drawer-btn"
      disabled={disabled}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: 30,
        padding: "0 12px",
        borderRadius: 999,
        border: `1px solid color-mix(in srgb, ${color} 34%, transparent)`,
        color,
        font: `600 13px/1 ${FONT}`,
        whiteSpace: "nowrap",
        verticalAlign: "middle",
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

/** A link inside a sentence that stays in Holo: underlined, the one place an underline is kept. */
export function InlineLink({ children, onClick, disabled = false }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="drawer-link"
      disabled={disabled}
      onClick={onClick}
      style={{ padding: 0, border: 0, background: "none", color: C.accent, fontFamily: FONT, fontWeight: 600, fontSize: "inherit", lineHeight: "inherit", textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" }}
    >
      {children}
    </button>
  );
}

export const link: CSSProperties = { color: C.accent, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 };

/** A quiet panel: a note, a warning, a key shown once. */
export function Panel({ children, style, role }: { children: ReactNode; style?: CSSProperties; role?: "status" | "alert" | "note" }) {
  return (
    <div role={role} style={{ padding: "12px 14px", borderRadius: 12, background: C.wash, color: C.ink, font: `400 14px/1.5 ${FONT}`, ...style }}>
      {children}
    </div>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p role="alert" style={{ margin: "10px 0 0", font: `500 14px/1.5 ${FONT}`, color: C.warn }}>
      {children}
    </p>
  );
}

export const table: CSSProperties = { width: "100%", borderCollapse: "collapse", font: `400 14px/1.45 ${FONT}`, color: C.ink };
export const th: CSSProperties = { ...label, textAlign: "left", padding: "0 8px 6px 0", fontSize: 11, verticalAlign: "bottom" };
export const td: CSSProperties = { padding: "9px 8px 9px 0", borderTop: `1px solid ${C.rule}`, verticalAlign: "top", textAlign: "left" };

/** A paragraph that is the page's plain statement that there is nothing here yet. */
export function Empty({ children }: { children: ReactNode }) {
  return <p style={{ ...body, color: C.muted, margin: 0 }}>{children}</p>;
}
