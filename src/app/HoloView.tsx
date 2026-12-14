"use client";

import { useEffect, useRef, useState } from "react";

import type { NaturalLaw } from "@/law/types";

export default function HoloView({ law }: { law: NaturalLaw }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const abort = new AbortController();
    import("./engine")
      .then(({ startHolo }) => startHolo(container, law, window.location.search, abort.signal))
      .then((handle) => {
        if (!handle) return;
        if (cancelled) {
          handle.stop();
          return;
        }
        stop = handle.stop;
        if (!handle.bench) setHint(`Click to look around · WASD to move · Space and Shift to rise and sink · ${handle.backend}`);
      })
      .catch((e: unknown) => {
        console.error(e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : e);
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      abort.abort();
      stop?.();
    };
  }, [law]);

  return (
    <>
      <div ref={ref} className="holo-root" />
      {hint && <div className="holo-hint">{hint}</div>}
      {error && <div className="holo-error">The world could not start: {error}</div>}
    </>
  );
}
