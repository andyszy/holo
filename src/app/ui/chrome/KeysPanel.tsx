"use client";

import { cornerPanel } from "./style";
import { type Levels, SLIDERS } from "./sound";

const KEYS: [string, string][] = [
  ["Drag", "Look around"],
  ["W A S D", "Walk"],
  ["Arrow keys", "Walk with up and down, turn with left and right"],
  ["Shift", "Run (hold while walking)"],
  ["Space", "Jump"],
  ["Deep water", "You swim; the same keys steer"],
  ["V", "Your own eyes or a view from behind (or the button by the speaker)"],
  ["Enter", "Write to #general"],
  ["Tab", "Open the drawer"],
  ["M", "Sound on or off"],
  ["Esc", "Close a menu"],
  ["?", "Show or hide this list"],
  ["Small lights", "Agents at work, in their person's colour. Point at one to see whose it is"],
  ["Moon in the north", "The steward. It glows while in office and wears a ring of beads while it rules"],
];

/** The same list for a touch screen, where there are no keys. */
const TOUCH: [string, string][] = [
  ["Pad, bottom left", "Walk; push to the rim to run"],
  ["Drag", "Look around"],
  ["Arrow button", "Jump"],
  ["Deep water", "You swim; the pad still steers"],
  ["Speaker", "Sound on or off"],
  ["Button beside the arrow", "Your own eyes or a view from behind"],
  ["Small lights", "Agents at work, in their person's colour. Tap one to see whose it is"],
  ["Moon in the north", "The steward. It glows while in office and wears a ring of beads while it rules"],
];

const label = { font: "700 11.5px/1 var(--holo-font)", letterSpacing: "0.06em", textTransform: "uppercase", color: "rgba(255,255,255,0.78)" } as const;

/** The `?` panel: every piece of help text Holo has, and the sound sliders under it. */
export default function KeysPanel({ touch, levels, onLevels }: { touch: boolean; levels: Levels; onLevels(levels: Levels): void }) {
  return (
    <div role="dialog" aria-label="Keys and sound" className="chrome-in" style={{ ...cornerPanel, maxWidth: "min(440px, calc(100vw - 40px))" }}>
      <table style={{ borderCollapse: "collapse" }}>
        <tbody>
          {(touch ? TOUCH : KEYS).map(([key, what]) => (
            <tr key={key}>
              <td style={{ padding: "3px 18px 3px 0", fontWeight: 600, whiteSpace: "nowrap", verticalAlign: "top" }}>{key}</td>
              <td style={{ padding: "3px 0", color: "rgba(255,255,255,0.85)" }}>{what}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ height: 1, background: "rgba(255,255,255,0.16)", margin: "14px 0 12px" }} />
      <div id="chrome-sound-label" style={label}>
        Sound
      </div>
      <div role="group" aria-labelledby="chrome-sound-label" style={{ display: "grid", gridTemplateColumns: "auto 1fr", alignItems: "center", columnGap: 14, rowGap: 6, marginTop: 8 }}>
        {SLIDERS.map(([key, name]) => (
          <label key={key} style={{ display: "contents" }}>
            <span style={{ fontSize: 13.5, whiteSpace: "nowrap" }}>{name}</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={levels[key]}
              className="chrome-range"
              onChange={(e) => onLevels({ ...levels, [key]: Number(e.currentTarget.value) })}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
