"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export default function Portrait({ capture, nearby }: { capture: () => Promise<Blob>; nearby: () => boolean }) {
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState("");
  const shutter = useRef(capture);
  const inRange = useRef(nearby);
  const generation = useRef(0);
  const photoUrl = useRef<string | null>(null);
  useLayoutEffect(() => {
    shutter.current = capture;
    inRange.current = nearby;
  }, [capture, nearby]);

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(async () => {
      if (document.hidden || !inRange.current()) {
        setSeconds(0);
        return;
      }
      if (seconds > 1) {
        setSeconds(seconds - 1);
        return;
      }
      setSeconds(0);
      setBusy(true);
      const current = generation.current;
      try {
        const blob = await shutter.current();
        if (current !== generation.current) return;
        const url = URL.createObjectURL(blob);
        photoUrl.current = url;
        setPhoto(url);
      } catch (e) {
        if (current === generation.current) setError(e instanceof Error ? e.message : "Could not take portrait.");
      } finally {
        if (current === generation.current) setBusy(false);
      }
    }, 1000);
    const cancel = () => { if (document.hidden) setSeconds(0); };
    document.addEventListener("visibilitychange", cancel);
    const range = window.setInterval(() => { if (!inRange.current()) setSeconds(0); }, 100);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(range);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [seconds]);

  useEffect(() => () => {
    generation.current++;
    if (photoUrl.current) URL.revokeObjectURL(photoUrl.current);
  }, []);

  function discard() {
    if (photoUrl.current) URL.revokeObjectURL(photoUrl.current);
    photoUrl.current = null;
    setPhoto(null);
    setError("");
  }

  return (
    <section style={{ marginTop: 12, borderTop: "1px solid #ffffff30", fontSize: 13 }}>
      <p>Only your avatar appears. Your picture stays on this device.</p>
      {photo ? <>
        {/* eslint-disable-next-line @next/next/no-img-element -- locally generated blob URL */}
        <img src={photo} alt="Your private portrait preview" style={{ display: "block", width: "100%", maxHeight: "34dvh", objectFit: "contain", marginBottom: 8 }} />
        <a className="card-btn" href={photo} download="holo-portrait.png">Save PNG (or long-press picture)</a>{" "}
        <button type="button" className="card-btn" onClick={discard}>Discard</button>
      </> : (
        <button type="button" className="card-btn" disabled={busy} onClick={() => { setError(""); setSeconds(seconds ? 0 : 3); }}>
          {busy ? "Taking portrait…" : seconds ? "Cancel" : "Take portrait"}
        </button>
      )}
      <span role="status" aria-live="polite" aria-atomic="true">{seconds ? ` Shutter in ${seconds}` : busy ? " Preparing your picture" : error}</span>
    </section>
  );
}
