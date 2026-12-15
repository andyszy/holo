/**
 * A small mark that says how someone is, beside their name, the same for
 * people, their agents and the steward:
 *
 * - `working`: three dots turning in a circle, in the text's colour; with
 *   reduced motion they stay put and brighten one after another;
 * - `here`: a solid green dot;
 * - `away`: a hollow grey ring;
 * - `waiting`: an amber ring, half full (an agent's plan held for a short balance);
 * - `out`: the away ring struck through (the steward, out until next month).
 *
 * About the text's x-height, and named for assistive technology. One mark for
 * every place: the world's captions build it without React
 * (`statusMarkElement`), panels use `<StatusMark kind="here" />`. Both make
 * the same SVG and share one small stylesheet, added the first time a mark is
 * made. The colours are today's over the sky and on the dark drawer; the light
 * drawer sets darker ones through CSS variables (`MARK_LIGHT`), so each mark
 * reaches 3:1 on its paper.
 */
export type StatusKind = "working" | "here" | "away" | "waiting" | "out";

export const STATUS_NAMES: Record<StatusKind, string> = { working: "working", here: "here", away: "away", waiting: "waiting", out: "out until next month" };

const GREEN = "#3fcf75";
const GREY = "#9aa3ad";
const AMBER = "#e0a23a";
/** The light drawer's colours (`--holo-mark-*`): 3:1 or more on its paper. */
export const MARK_LIGHT = { green: "#1f9a52", grey: "#6b7480", amber: "#b27410" } as const;

const green = `var(--holo-mark-green, ${GREEN})`;
const grey = `var(--holo-mark-grey, ${GREY})`;
const amber = `var(--holo-mark-amber, ${AMBER})`;

const SVG = "http://www.w3.org/2000/svg";
/** The three dots' centres on a 12-unit square, a third of a turn apart. */
const DOTS = [0, 1, 2].map((i) => {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
  return { cx: +(6 + 3.7 * Math.cos(a)).toFixed(2), cy: +(6 + 3.7 * Math.sin(a)).toFixed(2) };
});

/** One shape of a mark: an SVG element's name, its attributes and its inline style. */
interface Shape {
  tag: "circle" | "path";
  attrs: Record<string, string | number>;
  style?: Record<string, string>;
}

/** The shapes of every mark but `working`, on the 12-unit square. */
function shapes(kind: Exclude<StatusKind, "working">): Shape[] {
  const ring = (color: string): Shape => ({ tag: "circle", attrs: { cx: 6, cy: 6, r: 3.6, "stroke-width": 1.6 }, style: { fill: "none", stroke: color } });
  switch (kind) {
    case "here":
      return [{ tag: "circle", attrs: { cx: 6, cy: 6, r: 4.2 }, style: { fill: green } }];
    case "away":
      return [ring(grey)];
    case "waiting":
      return [ring(amber), { tag: "path", attrs: { d: "M2.4 6a3.6 3.6 0 0 0 7.2 0Z" }, style: { fill: amber } }];
    case "out":
      return [ring(grey), { tag: "path", attrs: { d: "M3.2 8.8 8.8 3.2", "stroke-width": 1.6, "stroke-linecap": "round" }, style: { fill: "none", stroke: grey } }];
  }
}

const CSS = `
.holo-mark { display: inline-block; width: 0.62em; height: 0.62em; vertical-align: 0.02em; flex: none; overflow: visible; }
.holo-mark-turn { transform-origin: 6px 6px; animation: holo-mark-turn 1.1s linear infinite; }
@keyframes holo-mark-turn { to { transform: rotate(360deg); } }
@keyframes holo-mark-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .holo-mark-turn { animation: none; }
  .holo-mark-turn circle { animation: holo-mark-pulse 1.2s ease-in-out infinite; }
  .holo-mark-turn circle:nth-child(2) { animation-delay: 0.4s; }
  .holo-mark-turn circle:nth-child(3) { animation-delay: 0.8s; }
}`;

function addStyle(): void {
  if (typeof document === "undefined" || document.getElementById("holo-mark-style")) return;
  const style = document.createElement("style");
  style.id = "holo-mark-style";
  style.textContent = CSS;
  document.head.appendChild(style);
}

const styleText = (style: Record<string, string> | undefined) => (style ? Object.entries(style).map(([k, v]) => `${k}: ${v}`).join("; ") : "");

/** The mark as a DOM element, for places drawn without React. `label` names it in place of the kind's own word. */
export function statusMarkElement(kind: StatusKind, label?: string): SVGSVGElement {
  addStyle();
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "holo-mark");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label ?? STATUS_NAMES[kind]);
  const add = (parent: Element, s: Shape) => {
    const el = document.createElementNS(SVG, s.tag);
    for (const [k, v] of Object.entries(s.attrs)) el.setAttribute(k, String(v));
    if (s.style) el.setAttribute("style", styleText(s.style));
    parent.appendChild(el);
  };
  if (kind === "working") {
    const g = document.createElementNS(SVG, "g");
    g.setAttribute("class", "holo-mark-turn");
    for (const d of DOTS) add(g, { tag: "circle", attrs: { ...d, r: 1.7, fill: "currentColor" } });
    svg.appendChild(g);
  } else for (const s of shapes(kind)) add(svg, s);
  return svg;
}

const camel = (attrs: Record<string, string | number>) => Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()), v]));

/** The mark in React. `label` names it in place of the kind's own word ("in office"). */
export function StatusMark({ kind, label }: { kind: StatusKind; label?: string }) {
  addStyle();
  return (
    <svg className="holo-mark" viewBox="0 0 12 12" role="img" aria-label={label ?? STATUS_NAMES[kind]}>
      {kind === "working" ? (
        <g className="holo-mark-turn">
          {DOTS.map((d, i) => (
            <circle key={i} cx={d.cx} cy={d.cy} r={1.7} fill="currentColor" />
          ))}
        </g>
      ) : (
        shapes(kind).map((s, i) => (s.tag === "circle" ? <circle key={i} {...camel(s.attrs)} style={s.style} /> : <path key={i} {...camel(s.attrs)} style={s.style} />))
      )}
    </svg>
  );
}
