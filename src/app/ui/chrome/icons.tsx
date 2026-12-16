"use client";

/**
 * The chrome's icons: Phosphor (MIT), regular weight, one import per icon so
 * the bundle carries only these. They take the button's colour.
 * The four-point star (`TwinkleIcon`) means an agent, everywhere in the interface; nothing else uses it.
 */
import { ArrowUpIcon as ArrowUp } from "@phosphor-icons/react/dist/csr/ArrowUp";
import { CoinsIcon as Coins } from "@phosphor-icons/react/dist/csr/Coins";
import { EyeIcon as Eye } from "@phosphor-icons/react/dist/csr/Eye";
import { TerminalWindowIcon as TerminalWindow } from "@phosphor-icons/react/dist/csr/TerminalWindow";
import { HammerIcon as Hammer } from "@phosphor-icons/react/dist/csr/Hammer";
import { PenNibIcon as PenNib } from "@phosphor-icons/react/dist/csr/PenNib";
import { PersonSimpleWalkIcon as PersonSimpleWalk } from "@phosphor-icons/react/dist/csr/PersonSimpleWalk";
import { SidebarSimpleIcon as SidebarSimple } from "@phosphor-icons/react/dist/csr/SidebarSimple";
import { SpeakerHighIcon as SpeakerHigh } from "@phosphor-icons/react/dist/csr/SpeakerHigh";
import { SpeakerSlashIcon as SpeakerSlash } from "@phosphor-icons/react/dist/csr/SpeakerSlash";
import { StarFourIcon as StarFour } from "@phosphor-icons/react/dist/csr/StarFour";
import { UserIcon as User } from "@phosphor-icons/react/dist/csr/User";
import { UserFocusIcon as UserFocus } from "@phosphor-icons/react/dist/csr/UserFocus";

const SIZE = 20;

export function SidebarIcon() {
  return <SidebarSimple size={SIZE} aria-hidden />;
}

export function PersonIcon({ size = SIZE }: { size?: number }) {
  return <User size={size} aria-hidden />;
}

/** A visitor looking around. */
export function VisitorIcon({ size = SIZE }: { size?: number }) {
  return <PersonSimpleWalk size={size} aria-hidden />;
}

export function SoundIcon({ silent }: { silent: boolean }) {
  return silent ? <SpeakerSlash size={SIZE} aria-hidden /> : <SpeakerHigh size={SIZE} aria-hidden />;
}

/** What the view button does: frame yourself from behind, or look through your own eyes again. */
export function ViewIcon({ behind }: { behind: boolean }) {
  return behind ? <Eye size={SIZE} aria-hidden /> : <UserFocus size={SIZE} aria-hidden />;
}

export function BuildLabel({ size = SIZE, showText = true }: { size?: number; showText?: boolean }) {
  return (
    <>
      <Hammer size={size} aria-hidden />
      {showText && "Build"}
    </>
  );
}

/** Send what is typed in the build box. */
export function SendIcon({ size = 18 }: { size?: number }) {
  return <ArrowUp size={size} weight="bold" aria-hidden />;
}

/** Build with Holo's agent, paid from the balance beside it. */
export function BalanceIcon({ size = 18 }: { size?: number }) {
  return <Coins size={size} aria-hidden />;
}

/** Build with your own coding agent. */
export function OwnAgentIcon({ size = 18 }: { size?: number }) {
  return <TerminalWindow size={size} aria-hidden />;
}

export function LegislateIcon() {
  return <PenNib size={SIZE} aria-hidden />;
}

/** An agent: the twinkle it shows as in the world, a four-point star. */
export function TwinkleIcon({ size = SIZE }: { size?: number }) {
  return <StarFour size={size} aria-hidden />;
}
