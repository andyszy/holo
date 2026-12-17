"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export default function Portrait({ capture }: { capture: () => HTMLCanvasElement }) {
  const [seconds, setSeconds] = useState(0);
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [error, setError] = useState("");
  const preview = useRef<HTMLCanvasElement>(null);
  const shutter = useRef(capture);
  useLayoutEffect(() => { shutter.current = capture; }, [capture]);
  useLayoutEffect(() => {
    if (photo && preview.current) {
      preview.current.getContext("2d")?.drawImage(photo, 0, 0);
    }
  }, [photo]);
  useEffect(() => {
    if (!seconds) return;
    const cancel = () => setSeconds(0);
    const timer = window.setTimeout(() => {
      if (document.hidden) return cancel();
      setSeconds(seconds - 1);
      if (seconds === 1) {
        try { setPhoto(shutter.current()); }
        catch (e) { setError(e instanceof Error ? e.message : "Could not take portrait."); }
      }
    }, 1000);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [seconds]);

  function save() {
    photo?.toBlob((blob) => {
      if (!blob) return setError("Could not save picture.");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "holo-portrait.png";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }, "image/png");
  }

  return (
    <section style={{ marginTop: 12, borderTop: "1px solid #ffffff30", fontSize: 13 }}>
      <p>Only your avatar appears. Your picture stays on this device.</p>
      {photo ? <>
        <canvas ref={preview} width={photo.width} height={photo.height} aria-label="Portrait preview" style={{ display: "block", width: "100%", maxHeight: "34dvh", objectFit: "contain", marginBottom: 8 }} />
        <button type="button" className="card-btn" onClick={save}>Save PNG</button>{" "}
        <button type="button" className="card-btn" onClick={() => { setPhoto(null); setError(""); }}>Discard</button>
      </> : (
        <button type="button" className="card-btn" onClick={() => { setError(""); setSeconds(seconds ? 0 : 3); }}>
          {seconds ? "Cancel" : "Take portrait"}
        </button>
      )}
      <span role="status">{seconds ? "  Shutter in " + seconds : error}</span>
    </section>
  );
}
