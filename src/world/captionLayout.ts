/**
 * One layout pass for every caption over the world: the site labels, people's
 * names and captions, twinkles' captions and the moon's. Each frame every
 * caption that shows hands over its box on screen (CSS pixels, before any
 * lift) and how far it is from the eye. Where two boxes would overlap, the
 * nearer one stays where it is and the other is lifted straight up until there
 * is GAP_PX between them. A twinkle's caption always goes above its own site's
 * label (`over`), wherever the two are.
 *
 * The lift eases over about EASE_MS so a caption never jumps, and snaps under
 * reduced motion. Boxes arrive from several loops (the beings, the people, the
 * site labels' own frame), so each step lays out the boxes handed over since
 * the step before: a caption's lift is at most one frame behind its box.
 */

/** Pixels kept between two captions, one over the other. */
export const GAP_PX = 6;
/** About how long a caption takes to reach its new place. */
export const EASE_MS = 120;

export interface CaptionBox {
  id: string;
  /** Centre line, CSS pixels. */
  x: number;
  /** The box's foot before any lift, CSS pixels from the top of the window. */
  bottom: number;
  w: number;
  h: number;
  /** Metres from the eye: the nearer stays in place. */
  depth: number;
  /** The id of a box this one must sit above when the two overlap (a twinkle over its own site's label). */
  over?: string;
}

/** The id a site's label goes by, from its place, so a twinkle working there can name it. */
export function siteCaptionId(x: number, z: number): string {
  return `site@${x.toFixed(1)},${z.toFixed(1)}`;
}

const overlaps = (ax: number, aw: number, aTop: number, aBottom: number, b: { x: number; w: number; top: number; bottom: number }, gap: number) =>
  Math.abs(ax - b.x) < (aw + b.w) / 2 && aTop < b.bottom + gap && aBottom > b.top - gap;

/**
 * How far to lift each box (pixels, 0 or more) so none overlaps another. Nearest
 * first; a box that names another in `over` is laid out after it. Pure.
 */
export function separate(boxes: readonly CaptionBox[], gap = GAP_PX): Map<string, number> {
  const order = [...boxes].sort((a, b) => a.depth - b.depth || (a.id < b.id ? -1 : 1));
  // A box laid out before the one it must sit over moves to just after it.
  for (let i = 0, guard = 0; i < order.length && guard < order.length * 4; i++, guard++) {
    const b = order[i]!;
    if (!b.over) continue;
    const j = order.findIndex((o) => o.id === b.over);
    if (j > i) {
      order.splice(i, 1);
      order.splice(j, 0, b);
      i--;
    }
  }
  const placed: { x: number; w: number; top: number; bottom: number }[] = [];
  const lifts = new Map<string, number>();
  for (const b of order) {
    let bottom = b.bottom;
    // Each move only goes up and clears one box, so this ends within placed.length moves.
    for (let pass = 0; pass <= placed.length; pass++) {
      const hit = placed.find((p) => overlaps(b.x, b.w, bottom - b.h, bottom, p, gap));
      if (!hit) break;
      bottom = hit.top - gap;
    }
    placed.push({ x: b.x, w: b.w, top: bottom - b.h, bottom });
    lifts.set(b.id, b.bottom - bottom);
  }
  return lifts;
}

/**
 * The top of the column over a box: its own top, or the top of any box that
 * reaches above it within its column (stacked on it, foot within the gap of its
 * head), and so on up. With `span`, the column is that wide, centred on the box,
 * and reaches `span.h` higher: what a card of that size standing over the box
 * would cover. `drawn` are boxes as drawn, lifts applied. Pure.
 */
type Drawn = { id: string; x: number; w: number; top: number; bottom: number };
export function stackTop(id: string, drawn: readonly Drawn[], span?: { w: number; h: number }, gap = GAP_PX): number | null {
  const start = drawn.find((d) => d.id === id);
  if (!start) return null;
  const w = span?.w ?? start.w;
  const reach = span?.h ?? 0;
  let top = start.top;
  const seen = new Set([id]);
  for (;;) {
    const at = top;
    const next = drawn.find((d) => !seen.has(d.id) && Math.abs(d.x - start.x) < (d.w + w) / 2 && d.top < at && d.bottom >= at - gap - 2 - reach);
    if (!next) return top;
    seen.add(next.id);
    top = Math.min(top, next.top);
  }
}

export class CaptionLayout {
  private boxes = new Map<string, CaptionBox>();
  private laid: CaptionBox[] = [];
  private readonly target = new Map<string, number>();
  private readonly current = new Map<string, number>();

  /** Hand over this frame's box for a caption that shows. */
  put(box: CaptionBox): void {
    this.boxes.set(box.id, box);
  }

  /** How far to draw a caption above its own place now, pixels. */
  lift(id: string): number {
    return this.current.get(id) ?? 0;
  }

  /** The top of the stack over a caption as drawn (see stackTop), or null when it does not show. */
  topOver(id: string, span?: { w: number; h: number }): number | null {
    const drawn = this.laid.map((b) => {
      const bottom = b.bottom - this.lift(b.id);
      return { id: b.id, x: b.x, w: b.w, top: bottom - b.h, bottom };
    });
    return stackTop(id, drawn, span);
  }

  /** Lay out the boxes handed over since the last step and ease toward it. `dt` seconds. */
  step(dt: number, still: boolean): void {
    this.laid = [...this.boxes.values()];
    this.boxes = new Map();
    const lifts = separate(this.laid);
    this.target.clear();
    for (const [id, v] of lifts) this.target.set(id, v);
    for (const id of [...this.current.keys()]) if (!this.target.has(id)) this.current.delete(id);
    // Exponential ease: about 95% of the way in EASE_MS.
    const k = still ? 1 : 1 - Math.exp((-3 * dt * 1000) / EASE_MS);
    for (const [id, want] of this.target) {
      const was = this.current.get(id);
      this.current.set(id, was === undefined ? want : was + (want - was) * k);
    }
  }
}
