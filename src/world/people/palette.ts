/**
 * One quiet colour per person, from a small hand-picked palette, chosen from
 * their name so it never changes. The colours are muted cloth tones picked to
 * stand apart from grass, sand and sea, by day and by moonlight: no greens
 * (grass), no sand beiges, no sea teals. Values are sRGB hex; the figure's
 * material turns them linear.
 */
export const PALETTE: readonly number[] = [
  0xb5573c, // terracotta
  0xc9903a, // ochre
  0x7b4a6a, // plum
  0x4f6d91, // slate blue
  0x394677, // indigo
  0xc07a86, // dusty rose
  0x8c3b47, // garnet
  0x45474f, // charcoal
  0xd9d2c6, // linen
  0xa0603a, // rust
];

/** FNV-1a over the name's UTF-16 code units: stable across machines. */
export function nameHash(name: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** This person's colour, as sRGB hex. */
export function colorFor(name: string): number {
  return PALETTE[nameHash(name) % PALETTE.length]!;
}
