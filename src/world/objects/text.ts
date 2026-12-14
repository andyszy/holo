/**
 * Text drawn into canvases for plaques and signs, in the product font.
 *
 * next/font self-hosts Hanken Grotesk under a generated family name and puts
 * that name in the CSS variable `--font-hanken` on the root element. Canvas 2D
 * needs the real family name, so we read the variable and fall back to the
 * plain stack when it is missing (tests, server rendering, a worker).
 */

export const FONT_STACK = "'Hanken Grotesk', system-ui, sans-serif";

/** The CSS font-family to use in a canvas `font` string. */
export function fontFamily(): string {
  if (typeof document === "undefined" || !document.documentElement) return FONT_STACK;
  const own = getComputedStyle(document.documentElement).getPropertyValue("--font-hanken").trim();
  return own ? `${own}, ${FONT_STACK}` : FONT_STACK;
}

/** Wait until the product font is ready at `weight`, so the first canvas draw uses it. */
export async function ensureFont(weight = 700): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    await document.fonts.load(`${weight} 32px ${fontFamily()}`);
  } catch {
    // A missing font only means the fallback face; drawing still works.
  }
}

/**
 * Break `text` into lines no wider than `maxWidthPx` with the context's current
 * font. "\n" always starts a new line; a single word wider than the limit gets
 * a line of its own.
 */
export function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidthPx: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) {
      out.push("");
      continue;
    }
    let line = words[0]!;
    for (let i = 1; i < words.length; i++) {
      const word = words[i]!;
      const next = `${line} ${word}`;
      if (ctx.measureText(next).width <= maxWidthPx) {
        line = next;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

/**
 * Like wrapLines, but evens out the line lengths: keeps the same number of
 * lines and narrows the limit until another line would be needed. "founded
 * 12/14/2026 by Andy Szybalski" becomes two balanced lines rather than a long
 * line and an orphan.
 */
export function wrapBalanced(ctx: CanvasRenderingContext2D, text: string, maxWidthPx: number): string[] {
  const base = wrapLines(ctx, text, maxWidthPx);
  if (base.length < 2) return base;
  let lo = 0;
  let hi = maxWidthPx;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (wrapLines(ctx, text, mid).length > base.length) lo = mid;
    else hi = mid;
  }
  return wrapLines(ctx, text, hi);
}
