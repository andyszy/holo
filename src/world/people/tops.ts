/**
 * How tall people stand, read from the look itself, so names and the view
 * from behind fit any painted look (sprout, islet, local and whatever comes
 * next) without numbers to keep in step.
 *
 * A look may say where names sit (`nameTop`: the top of its tallest hair or
 * hat at height 1). Otherwise each person's own top is measured from the head
 * geometry, whose vertices are tagged with what they belong to (kit.ts):
 * shown always, or only for one thing on top, one hair style, one garment or
 * one trim on a hat. The highest point of each is found once, when the look
 * is built; a person's top is the highest of the parts they wear, lifted to
 * the neck and scaled by their size. Allocates nothing per call.
 */
import type { BufferGeometry } from "three";

import { GARMENT_VARIANT, HAIR_VARIANT, TRIM_VARIANT } from "./kit";
import type { Outfit, PuppetLook } from "./puppet";

/** A name floats this far above the top of a person's hair or hat, in metres. */
export const NAME_GAP = 0.18;

/** The highest y for each variant tag, at index tag + 1 (-1 always shown). */
function highest(g: BufferGeometry): Float32Array {
  const out = new Float32Array(TRIM_VARIANT + 64 + 1).fill(-Infinity);
  const pos = g.getAttribute("position");
  const tag = g.getAttribute("tag");
  if (!pos) return out;
  for (let i = 0; i < pos.count; i++) {
    const v = tag ? Math.round(tag.getY(i)) + 1 : 0;
    if (v < 0 || v >= out.length) continue;
    const y = pos.getY(i);
    if (y > out[v]!) out[v] = y;
  }
  return out;
}

/** A look's own name height, where it gives one (local.ts). */
function nameTopOf(look: PuppetLook): number | undefined {
  const t = (look as PuppetLook & { nameTop?: number }).nameTop;
  return typeof t === "number" && Number.isFinite(t) ? t : undefined;
}

/**
 * The height of the top of a person's hair or hat above their feet, in
 * metres, standing upright, for a person dressed by `look`.
 */
export function headTops(look: PuppetLook): (o: Outfit) => number {
  const given = nameTopOf(look);
  if (given !== undefined) return (o) => given * o.height;
  const head = highest(look.head);
  const neck = look.neck[1];
  const at = (v: number) => head[v + 1]!;
  return (o) =>
    (neck +
      Math.max(
        at(-1),
        at(o.top),
        at(HAIR_VARIANT + o.hairStyle),
        at(GARMENT_VARIANT + (o.garment ?? 0)),
        at(TRIM_VARIANT + o.top * 4 + (o.extra ?? 0)),
      )) *
    o.height;
}

/**
 * A typical person's stature in this look, crown of the bare head to the
 * feet, in metres: the head's always-shown parts, at the middle of the sizes
 * the look dresses people in.
 */
export function statureOf(look: PuppetLook): number {
  const bare = highest(look.head)[0]!;
  const crown = Number.isFinite(bare) ? look.neck[1] + bare : (nameTopOf(look) ?? 1.7);
  const sizes: number[] = [];
  for (let i = 0; i < 101; i++) sizes.push(look.dress(`person-${i}`).height);
  sizes.sort((a, b) => a - b);
  return crown * sizes[50]!;
}
