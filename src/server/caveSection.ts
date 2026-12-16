import { crc32, deflateSync } from "node:zlib";
import { type Cave, CELL, capHeight, capTiles, caveBounds, surfaceAt, tileHeight, tiles } from "../hooks/caves";

/** Section through the middle of the ramp (north to the right), then the whole plan, north up. */
export function caveSection(c: Cave) {
  const w = 720, h = 720;
  const stride = 1 + w * 3;
  const image = Buffer.alloc(h * stride);
  const rect = (x: number, y: number, width: number, height: number, color: number) => {
    for (let row = Math.max(0, Math.round(y)); row < Math.min(h, Math.round(y + height)); row++)
      for (let col = Math.max(0, Math.round(x)); col < Math.min(w, Math.round(x + width)); col++)
        image.writeUIntBE(color, row * stride + 1 + 3 * col, 3);
  };
  const { min, max } = caveBounds(c);
  const span = max[2] - min[2];
  const scale = Math.min(660 / span, 290 / (max[1] - min[1]));
  const plan = Math.min(640 / (max[0] - min[0]), 320 / span);
  rect(0, 0, w, 360, 0xc5e6ed);
  rect(0, 360, w, 360, 0x263239);
  const x = (c.mouth[0] + 0.5) * CELL;
  const list = tiles(c);
  const caps = capTiles(c).filter(t => t.i === c.mouth[0]);
  const section = new Map<number, number[]>();
  for (let j = c.mouth[1] + 1; j >= min[2] / CELL; j--) section.set(j, surfaceAt(c.mouth[0], j));
  for (const t of list) {
    const color = Math.min(...t.floor) < 0 ? 0x43c2d9 : t.slope ? 0xffbb60 : 0xfff3c9;
    rect(40 + (t.i * CELL - min[0]) * plan, 380 + (t.j * CELL - min[2]) * plan, CELL * plan - 1, CELL * plan - 1, color);
  }
  for (let col = 0; col + 0.5 < span * scale; col++) {
    const z = max[2] - (col + 0.5) / scale;
    const j = Math.floor(z / CELL);
    const t = list.find(t => t.i === c.mouth[0] && t.j === j);
    const screen = (y: number) => 320 - (y - min[1]) * scale;
    const cap = caps.find(t => t.j === j);
    const ground = cap ? capHeight(cap, x, z) : tileHeight({ i: c.mouth[0], j, floor: section.get(j)! }, x, z);
    rect(30 + col, screen(ground), 1, 360 - screen(ground), 0x59473d);
    if (t) {
      const floor = tileHeight(t, x, z);
      const top = screen(tileHeight({ ...t, floor: t.roof }, x, z));
      rect(30 + col, top, 1, screen(floor) - top, t.slope ? 0xffbb60 : 0xfff3c9);
      if (floor < 0) rect(30 + col, screen(0), 1, screen(floor) - screen(0), 0x43c2d9);
    }
  }
  const chunk = (name: string, data: Buffer) => {
    const block = Buffer.alloc(data.length + 12);
    block.writeUInt32BE(data.length);
    block.write(name, 4);
    data.copy(block, 8);
    block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
    return block;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header.set([8, 2], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(image)), chunk("IEND", Buffer.alloc(0))]);
}
