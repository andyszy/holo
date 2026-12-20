"use client";

import { useEffect, useRef, useState } from "react";
import { LAW_FILES } from "../../../../convex/law";
import { poseAt } from "@/hooks/motion";
import type { Bell, Pitch } from "@/net/visitorsHere";
import type { HoloView } from "../../engine";

const { tidebell_range_meters: range, tidebell_pitches_hz: pitches } = LAW_FILES["natural/presence.md"];
const keys = [0, 1, 2, 3] as const;
const labels = ["G", "B", "D", "G′"] as const;
const beat = 0.72;
const partials = [
  [1, 1, 3.6], [2.005, 0.44, 2.4], [2.71, 0.25, 1.69],
  [4.18, 0.12, 0.87], [6.01, 0.051, 0.44],
] as const;

function ring(audio: AudioContext, note: number, when: number, volume: number) {
  for (const [ratio, level, length] of partials) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = pitches[note]! * ratio;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(volume * level, when + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.00001, when + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(when);
    osc.stop(when + length + 0.02);
  }
}

type Player = Pick<HoloView, "position" | "worldTime" | "playTidebell">;

function inRange(bell: Bell, view: Player) {
  const base = bell.motion && !bell.motion.blocked ? poseAt(bell.motion, view.worldTime()) : bell.position;
  const feet = view.position();
  return Math.hypot(feet.x - base.x, feet.y - bell.position.y, feet.z - base.z) <= range;
}

export default function Tidebell({ bell, view }: { bell: Bell; view: Player }) {
  const [near, setNear] = useState(() => inRange(bell, view));
  const [notes, setNotes] = useState<Pitch[]>([]);
  const [message, setMessage] = useState("");
  const [locked, setLocked] = useState(false);
  const [light, setLight] = useState<{ note: number; reply: boolean } | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const origin = useRef(0);
  const timers = useRef<number[]>([]);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNear(inRange(bell, view)), 200);
    return () => window.clearInterval(timer);
  }, [bell, view]);

  useEffect(() => () => {
    timers.current.forEach(window.clearTimeout);
    void audio.current?.close();
    audio.current = null;
  }, []);

  function later(fn: () => void, ms: number) {
    timers.current.push(window.setTimeout(fn, ms));
  }

  async function play(phrase: Pitch[]) {
    section.current?.focus({ preventScroll: true });
    setLocked(true);
    setMessage("Listening for an answer…");
    const ctx = audio.current!;
    try {
      await ctx.resume();
      if (ctx !== audio.current) return;
      const previous = await view.playTidebell(bell, phrase);
      if (ctx !== audio.current) return;
      if (previous && "wait" in previous) {
        setMessage(`Another phrase just rang. Wait ${Math.ceil(previous.wait / 1000)} s.`);
        later(() => {
          setMessage("Ready to share your four notes.");
          setLocked(false);
        }, previous.wait);
        return;
      }
      setMessage(previous ? "Duet · You in gold, the last player in sea green." : "First song · Your four notes ring alone.");
      const now = ctx.currentTime;
      const start = origin.current + (Math.ceil((now - origin.current) / beat) + 1) * beat;
      for (let k = 0; k < 8; k++) {
        const time = start + beat * k;
        const note = phrase[k % 4]!;
        ring(ctx, note, time, 0.082);
        later(() => setLight({ note, reply: false }), (time - now) * 1000);
        if (previous) {
          const reply = previous[k % 4]!;
          ring(ctx, reply, time + beat / 2, 0.05);
          later(() => setLight({ note: reply, reply: true }), (time + beat / 2 - now) * 1000);
        }
      }
      later(() => {
        setLight(null);
        setMessage("Four notes left for the next player.");
        setNotes([]);
        setLocked(false);
        timers.current = [];
      }, (start - now + 8 * beat) * 1000);
    } catch {
      setMessage("Could not play. Check sound, connection and distance, then retry.");
      setLocked(false);
    }
  }

  function strike(note: Pitch) {
    if (locked || notes.length === 4 || !inRange(bell, view)) return;
    try {
      const ctx = audio.current ??= new AudioContext();
      if (!notes.length) origin.current = ctx.currentTime;
      if (ctx.state !== "running") void ctx.resume().catch(() => setMessage("Turn on sound and try again."));
      ring(ctx, note, ctx.currentTime, 0.105);
    } catch {
      setMessage("This browser could not play sound.");
      return;
    }
    const phrase = [...notes, note];
    setNotes(phrase);
    setMessage("");
    if (phrase.length === 4) void play(phrase);
  }

  useEffect(() => {
    const dialog = section.current?.closest("[data-inspect-card]");
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.metaKey || e.ctrlKey || !/^[1-4]$/.test(e.key) ||
          !dialog?.contains(document.activeElement)) return;
      e.preventDefault();
      section.current?.querySelectorAll("button")[Number(e.key) - 1]?.click();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  return (
    <section ref={section} tabIndex={-1} aria-label="Play Tidebell" style={{ fontSize: 13, paddingBlock: 10, borderBottom: "1px solid #ffffff26", outline: "none" }}>
      Tap four notes or press 1–4. The next player will hear your notes. Sound stays on your device.
      <div style={{ display: "flex", gap: 7, marginBlock: 10 }}>
        {keys.map(i => {
          const lit = light ? light.note === i : notes.at(-1) === i;
          const color = light?.reply ? "#89e8d5" : "#ffda92";
          return (
            <button key={i} type="button" aria-label={`${i + 1}: ${i === 3 ? "High G" : labels[i]}`}
              disabled={!near || locked || notes.length === 4} onClick={() => strike(i)}
              style={{
                flex: 1, minWidth: 0, height: 66, borderRadius: "20px 20px 9px 9px", border: "1px solid #daa765",
                background: lit ? color : "linear-gradient(#815434, #41281c 80%, #9b6736)",
                color: lit ? "#201a15" : "#ffe4b3", boxShadow: lit ? `0 0 15px ${color}50` : "none",
                opacity: near || locked ? 1 : 0.5, cursor: near && !locked ? "pointer" : "default",
                touchAction: "manipulation", font: "600 21px Georgia, serif",
              }}>
              {labels[i]}<small style={{ display: "block", font: "12px system-ui" }}>{i + 1}</small>
            </button>
          );
        })}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44, flexWrap: "wrap" }}>
        <span aria-label="Your phrase" style={{ color: "#ffda92", fontSize: 16, letterSpacing: 2 }}>
          {keys.map(i => notes[i] === undefined ? "·" : labels[notes[i]]).join(" ")}
        </span>
        {!locked && notes.length > 0 && <>
          <button type="button" className="card-btn" onClick={() => {
            section.current?.focus({ preventScroll: true });
            setNotes([]);
            setMessage("");
          }}>Clear</button>
          {notes.length === 4 && <button type="button" className="card-btn" disabled={!near}
            onClick={() => { if (inRange(bell, view)) void play(notes); }}>Retry</button>}
        </>}
      </div>
      <div role="status" style={{ minHeight: "3em", color: "#c4e5df" }}>
        {!near && !locked ? `Come within ${range} m of the bell’s base.` : message || `${notes.length} of 4 · The fourth note shares the phrase.`}
      </div>
    </section>
  );
}
