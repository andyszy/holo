"use client";

import { type CSSProperties, useEffect } from "react";

import { FONT, unfocus } from "../kit";

export interface Toast {
  id: number;
  text: string;
  /** A site's toast opens that build in the drawer. */
  siteId?: string;
}

/** How long a toast stays; the CSS fade (`chrome-toast`) is timed to match. */
export const TOAST_MS = 6000;

const look: CSSProperties = {
  minHeight: 40,
  maxWidth: "100%",
  boxSizing: "border-box",
  padding: "10px 18px",
  borderRadius: 20,
  font: `600 14px/1.35 ${FONT}`,
  textAlign: "center",
};

/** One toast at a time, top centre; each fades after six seconds. */
export default function Toasts({ toast, style, onDone, onOpenSite }: { toast: Toast | null; style: CSSProperties; onDone(id: number): void; onOpenSite(siteId: string): void }) {
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => onDone(toast.id), TOAST_MS);
    return () => window.clearTimeout(t);
  }, [toast, onDone]);

  return (
    <div role="status" aria-live="polite" className="chrome-move" style={{ ...style, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
      {toast &&
        (toast.siteId ? (
          <button
            key={toast.id}
            type="button"
            className="glass chrome-toast"
            data-glass=""
            style={{ ...look, pointerEvents: "auto" }}
            onClick={(e) => {
              unfocus(e);
              onOpenSite(toast.siteId!);
              onDone(toast.id);
            }}
          >
            {toast.text}
          </button>
        ) : (
          <div key={toast.id} className="glass chrome-toast" data-glass="" style={look}>
            {toast.text}
          </div>
        ))}
    </div>
  );
}
