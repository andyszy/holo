"use client";

/**
 * The chrome's icons: Phosphor (MIT), regular weight, one import per icon so
 * the bundle carries only these. They take the button's colour.
 * The four-point star (`TwinkleIcon`) means an agent, everywhere in the interface; nothing else uses it.
 */
import { EyeIcon as Eye } from "@phosphor-icons/react/dist/csr/Eye";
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

export function LegislateIcon() {
  return <PenNib size={SIZE} aria-hidden />;
}

/** An agent: the twinkle it shows as in the world, a four-point star. */
export function TwinkleIcon({ size = SIZE }: { size?: number }) {
  return <StarFour size={size} aria-hidden />;
}
