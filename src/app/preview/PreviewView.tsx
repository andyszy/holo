"use client";

import { useEffect, useRef } from "react";

import type { NaturalLaw } from "@/law/types";

export default function PreviewView({ law }: { law: NaturalLaw }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const abort = new AbortController();
    import("../engine")
      .then(({ startHolo }) => startHolo(container, law, window.location.search, abort.signal, { preview: true }))
      .then((handle) => {
        if (!handle) return;
        if (cancelled) handle.stop();
        else stop = handle.stop;
      })
      .catch((e: unknown) => console.error(e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : e));
    return () => {
      cancelled = true;
      abort.abort();
      stop?.();
    };
  }, [law]);
  return <div ref={ref} className="holo-root" />;
}
