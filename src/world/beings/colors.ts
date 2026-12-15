/**
 * A twinkle's colour: its person's colour (src/world/people/palette.ts), made
 * into light. The palette is muted cloth, so the hue is kept and lifted to a
 * clear, light tint that still reads as that person's. The two greys of the
 * palette (charcoal and linen) have no hue to keep: charcoal becomes a cool
 * silver and linen a warm white. The steward's own twinkles are moonstone.
 */
import { Color, SRGBColorSpace } from "three";

import { colorFor } from "@/world/people/palette";
import { STEWARD_COLOR } from "./stewardSky";

const hsl = { h: 0, s: 0, l: 0 };

/** The light colour (linear) for a twinkle of the person named `name`. */
export function twinkleColor(name: string, out = new Color()): Color {
  return lightOf(colorFor(name), out);
}

/** The steward's twinkles, linear. */
export function stewardTwinkleColor(out = new Color()): Color {
  return out.setHex(STEWARD_COLOR);
}

/** Lift a cloth colour (sRGB hex) to a light of the same hue. */
export function lightOf(hex: number, out = new Color()): Color {
  out.setHex(hex);
  out.getHSL(hsl, SRGBColorSpace);
  if (hsl.s < 0.12) {
    // No hue to keep: a dark grey becomes silver, a pale one warm white.
    return hsl.l < 0.5 ? out.setRGB(0.72, 0.8, 0.96, SRGBColorSpace) : out.setRGB(1.0, 0.9, 0.74, SRGBColorSpace);
  }
  out.setHSL(hsl.h, Math.min(1, Math.max(0.7, hsl.s * 1.35)), 0.7, SRGBColorSpace);
  return out;
}
