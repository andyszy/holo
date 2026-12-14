import { Icon } from "../kit";

export function SidebarIcon() {
  return (
    <Icon>
      <rect x="3.5" y="5" width="17" height="14" rx="3" />
      <path d="M9.5 5v14" />
    </Icon>
  );
}

export function PersonIcon() {
  return (
    <Icon>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </Icon>
  );
}

export function SoundIcon({ silent }: { silent: boolean }) {
  return (
    <Icon>
      <path d="M4 9v6h4l5 4V5L8 9z" />
      {silent ? <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" /> : <path d="M16 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10" />}
    </Icon>
  );
}
