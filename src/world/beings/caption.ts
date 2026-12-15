/**
 * A caption in the world, text only, as a centred stack over what it names:
 * the name on top, for the steward a smaller second line with its state in
 * words, then the status mark, centred directly over the head (or over the
 * twinkle, or over the moon). Name and mark share one centre line through the
 * thing, so the mark never moves with the name's length. Between the thing
 * and the mark, about one mark's height; between the mark and the name, about
 * half the name's x-height.
 *
 * Near the top of the screen the stack keeps 8 px inside the window: it slides
 * down over the head rather than leave the screen. Near a side it slides in,
 * so the whole name stays readable; the mark then sits off the head's line.
 * No React: the world builds and moves it once a frame.
 */
import { statusMarkElement, type StatusKind } from "@/app/ui/StatusMark";

export interface Caption {
  /** "mika", "mika's Claude", "the steward". */
  name: string;
  /** The steward's state in words; "" for none. */
  line: string;
  mark: StatusKind | null;
  /** The whole caption in words, for assistive technology ("mika's Claude · checking a plan"). */
  words: string;
}

/** The mark's size in the world (its font size times 0.62), and the gap under it. */
const MARK_FONT_PX = 18;
const MARK_PX = MARK_FONT_PX * 0.62;
/** Keep this far inside the window. */
const EDGE = 8;

export interface CaptionLayer {
  /**
   * Show `c` with its mark over (x, y), CSS pixels, drawn `lift` pixels higher
   * (the shared layout's, src/world/captionLayout.ts). Returns the stack's top
   * centre as drawn, and its box before the lift, for the layout.
   */
  show(c: Caption & { x: number; y: number }, viewportWidth: number, lift?: number): { x: number; y: number; w: number; h: number; bottom: number };
  hide(): void;
  remove(): void;
}

export function makeCaption(): CaptionLayer {
  const el = document.createElement("div");
  el.setAttribute("role", "status");
  el.dataset.holoCaption = "";
  Object.assign(el.style, {
    position: "fixed",
    left: "0",
    top: "0",
    zIndex: "19",
    pointerEvents: "none",
    visibility: "hidden",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    color: "#fff",
    font: "600 15px/1.15 var(--holo-font)",
    textAlign: "center",
    textShadow: "0 1px 2px rgba(0, 0, 0, 0.6), 0 0 10px rgba(0, 0, 0, 0.35)",
    whiteSpace: "nowrap",
    willChange: "transform",
  });
  const name = document.createElement("span");
  const line = document.createElement("span");
  Object.assign(line.style, { font: "500 12.5px/1.2 var(--holo-font)", marginTop: "1px" });
  const markBox = document.createElement("span");
  // Half the name's x-height (about 7.5 px at 15 px) between the name and the mark.
  Object.assign(markBox.style, { display: "flex", fontSize: `${MARK_FONT_PX}px`, lineHeight: "0", marginTop: "4px", filter: "drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.55))" });
  el.append(name, line, markBox);
  document.body.appendChild(el);

  let shown = "";
  let size = { w: 0, h: 0 };
  return {
    show(c, vw, lift = 0) {
      const look = `${c.name}|${c.line}|${c.mark ?? ""}|${c.words}`;
      if (look !== shown) {
        shown = look;
        name.textContent = c.name;
        line.textContent = c.line;
        line.style.display = c.line ? "" : "none";
        markBox.replaceChildren(...(c.mark ? [statusMarkElement(c.mark)] : []));
        markBox.style.display = c.mark ? "flex" : "none";
        el.setAttribute("aria-label", c.words);
        el.style.visibility = "visible";
        size = { w: el.offsetWidth, h: el.offsetHeight };
      }
      // The stack's foot sits one mark's height over the thing; it stays inside the window.
      const bottom = Math.max(EDGE + size.h, c.y - MARK_PX);
      const x = Math.min(Math.max(c.x, EDGE + size.w / 2), Math.max(EDGE + size.w / 2, vw - EDGE - size.w / 2));
      const drawn = Math.max(EDGE + size.h, bottom - lift);
      el.style.transform = `translate(${x.toFixed(1)}px, ${drawn.toFixed(1)}px) translate(-50%, -100%)`;
      return { x, y: drawn - size.h, w: size.w, h: size.h, bottom };
    },
    hide() {
      if (shown === "") return;
      shown = "";
      el.style.visibility = "hidden";
    },
    remove() {
      el.remove();
    },
  };
}
