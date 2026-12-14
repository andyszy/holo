"use client";

/**
 * The chrome's icons: Phosphor (MIT), regular weight, one import per icon so
 * the bundle carries only these. They take the button's colour.
 */
import { HammerIcon as Hammer } from "@phosphor-icons/react/dist/csr/Hammer";
import { MagicWandIcon as MagicWand } from "@phosphor-icons/react/dist/csr/MagicWand";
import { SidebarSimpleIcon as SidebarSimple } from "@phosphor-icons/react/dist/csr/SidebarSimple";
import { SpeakerHighIcon as SpeakerHigh } from "@phosphor-icons/react/dist/csr/SpeakerHigh";
import { SpeakerSlashIcon as SpeakerSlash } from "@phosphor-icons/react/dist/csr/SpeakerSlash";
import { UserIcon as User } from "@phosphor-icons/react/dist/csr/User";

const SIZE = 20;

export function SidebarIcon() {
  return <SidebarSimple size={SIZE} aria-hidden />;
}

export function PersonIcon({ size = SIZE }: { size?: number }) {
  return <User size={size} aria-hidden />;
}

export function SoundIcon({ silent }: { silent: boolean }) {
  return silent ? <SpeakerSlash size={SIZE} aria-hidden /> : <SpeakerHigh size={SIZE} aria-hidden />;
}

export function BuildIcon() {
  return <Hammer size={SIZE} aria-hidden />;
}

export function LegislateIcon() {
  return <MagicWand size={SIZE} aria-hidden />;
}
