"use client";

import { useState } from "react";

import type { HoloView } from "../../../engine";
import { releaseSite, type Site } from "@/net";
import { aboutMinutes, clockTime, plainError } from "../../kit";
import { Button, C, Empty, ErrorLine, Label, PageHead, Panel, body, small } from "../parts";
import { useNow } from "../useNow";

/** "3" or "1.5": a site's width in metres. */
function metres(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}

export default function BuildPage({ siteId, sites, view, onClose }: { siteId: string; sites: Site[]; view: HoloView | null; onClose(): void }) {
  const now = useNow(15_000);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const site = sites.find((s) => s.id === siteId);

  if (!site) {
    return (
      <>
        <Label style={{ marginBottom: 10 }}>Builds</Label>
        <Empty>This build has finished or its site was released.</Empty>
      </>
    );
  }

  const sand = site.by === "a visitor";
  const total = Math.max(1, site.doneAbout - site.startedAt);
  const done = Math.min(1, Math.max(0, (now - site.startedAt) / total));

  async function release(id: string) {
    setBusy(true);
    setError(null);
    try {
      await releaseSite(id);
      setConfirming(false);
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        kicker={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", background: "#2fb866", boxShadow: "0 0 0 3px rgba(47,184,102,.22)" }} />
            {sand ? "Building · sand" : "Building · permanent"}
          </span>
        }
        title={site.title}
      />
      <p style={{ ...small, marginTop: -8 }}>by {sand ? "a visitor's agent" : site.by}</p>

      <Panel style={{ margin: "18px 0 0", padding: "14px 16px" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <strong style={{ fontWeight: 700, fontSize: 15 }}>Ready {aboutMinutes(site.doneAbout - now)}</strong>
          <span style={{ flex: 1 }} />
          <span style={{ color: C.muted, fontSize: 13.5 }}>
            site {metres(site.radius * 2)} m across, claimed {clockTime(site.startedAt)}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Time since the site was claimed, against the agent's estimate"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(done * 100)}
          style={{ marginTop: 10, height: 4, borderRadius: 2, background: `color-mix(in srgb, ${C.ink} 14%, transparent)`, overflow: "hidden" }}
        >
          <div style={{ width: `${done * 100}%`, height: "100%", background: C.ink, borderRadius: 2 }} />
        </div>
      </Panel>

      <p style={{ ...body, margin: "18px 0 0", fontSize: 14, color: C.muted }}>Holo charges nothing for this build. The agent&apos;s model use is billed by its maker.</p>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 20 }}>
        <Button
          primary
          disabled={!view}
          onClick={() => {
            view?.standAt(site.x, site.z + site.radius + 4, site.x, site.z);
            onClose();
          }}
        >
          Go to the site
        </Button>
        {site.mine ? (
          confirming ? (
            <>
              <Button disabled={busy} onClick={() => void release(site.id)} style={{ color: C.warn, borderColor: C.warn }}>
                {busy ? "Releasing…" : "Release it"}
              </Button>
              <Button disabled={busy} onClick={() => setConfirming(false)}>
                Keep building
              </Button>
            </>
          ) : (
            <Button onClick={() => setConfirming(true)}>Stop and release the site</Button>
          )
        ) : null}
      </div>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </>
  );
}
