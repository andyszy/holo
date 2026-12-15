/**
 * A small mark that says how someone is, beside their name: `working` (three
 * dots turning in a circle, in the text's colour; with reduced motion they
 * pulse in place), `here` (a solid green dot) and `away` (a hollow grey ring).
 * About the text's x-height, and named for assistive technology.
 *
 * One mark for every place that shows people, agents and the steward: the
 * twinkle's caption builds it without React (`statusMarkElement`), panels use
 * `<StatusMark kind="here" />`. Both make the same SVG and share one small
 * stylesheet, added to the page the first time a mark is made.
 */
export type StatusKind = "working" | "here" | "away";

const NAMES: Record<StatusKind, string> = { working: "working", here: "here", away: "away" };
const GREEN = "#3fcf75";
const GREY = "#9aa3ad";
const SVG = "http://www.w3.org/2000/svg";
/** The three dots' centres on a 12-unit square, a third of a turn apart. */
const DOTS = [0, 1, 2].map((i) => {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
  return { cx: +(6 + 3.7 * Math.cos(a)).toFixed(2), cy: +(6 + 3.7 * Math.sin(a)).toFixed(2) };
});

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

/** The mark as a DOM element, for places drawn without React. */
export function statusMarkElement(kind: StatusKind): SVGSVGElement {
  addStyle();
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "holo-mark");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", NAMES[kind]);
  const circle = (parent: Element, attrs: Record<string, string | number>) => {
    const c = document.createElementNS(SVG, "circle");
    for (const [k, v] of Object.entries(attrs)) c.setAttribute(k, String(v));
    parent.appendChild(c);
  };
  if (kind === "working") {
    const g = document.createElementNS(SVG, "g");
    g.setAttribute("class", "holo-mark-turn");
    for (const d of DOTS) circle(g, { ...d, r: 1.7, fill: "currentColor" });
    svg.appendChild(g);
  } else if (kind === "here") circle(svg, { cx: 6, cy: 6, r: 4.2, fill: GREEN });
  else circle(svg, { cx: 6, cy: 6, r: 3.6, fill: "none", stroke: GREY, "stroke-width": 1.6 });
  return svg;
}

/** The mark in React. */
export function StatusMark({ kind }: { kind: StatusKind }) {
  addStyle();
  return (
    <svg className="holo-mark" viewBox="0 0 12 12" role="img" aria-label={NAMES[kind]}>
      {kind === "working" ? (
        <g className="holo-mark-turn">
          {DOTS.map((d, i) => (
            <circle key={i} cx={d.cx} cy={d.cy} r={1.7} fill="currentColor" />
          ))}
        </g>
      ) : kind === "here" ? (
        <circle cx={6} cy={6} r={4.2} fill={GREEN} />
      ) : (
        <circle cx={6} cy={6} r={3.6} fill="none" stroke={GREY} strokeWidth={1.6} />
      )}
    </svg>
  );
}
