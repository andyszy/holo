import { useEffect, useState } from "react";

import { worldTime } from "@/net";

/** The world's synced clock in milliseconds (worldTime() counts seconds), read again every `everyMs`. */
const nowMs = () => Math.round(worldTime() * 1000);

export function useNow(everyMs: number): number {
  const [now, setNow] = useState(nowMs);
  useEffect(() => {
    const id = window.setInterval(() => setNow(nowMs()), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return now;
}
