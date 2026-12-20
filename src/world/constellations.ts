import { Matrix3, Vector3 } from "three";
import { LATITUDE_DEG } from "./clock";
import rows from "./stars.json";

// stars.json: HYG Database v4.0, David Nash / Astronexus, adapted under CC BY-SA 4.0.
// https://github.com/astronexus/HYG-Database/tree/main/hyg/CURRENT
// https://creativecommons.org/licenses/by-sa/4.0/
// HIP entries through magnitude 4.2. HIP, J2000 RA (hours), declination (degrees),
// visual magnitude, B-V colour index (0.4 where missing). The figures are our own.
const rad = Math.PI / 180;
export const catalog = new Map(rows.map(([hip, hours, degrees, magnitude, color]) => {
  const ra = hours! * 15 * rad;
  const dec = degrees! * rad;
  const direction = new Vector3(Math.cos(ra) * Math.cos(dec), Math.sin(ra) * Math.cos(dec), Math.sin(dec));
  return [hip!, { direction, magnitude: magnitude!, color: color! }];
}));

export const figures = {
  Orion: [[24436, 25930, 25336, 26207, 27989, 26727, 27366, 24436], [25930, 26311, 26727], [25336, 27989], [26311, 26241]],
  Taurus: [[25428, 20889, 20455, 20205, 20894, 21421, 26451], [20205, 18724, 15900]],
  Gemini: [[36850, 32246, 30343, 29655], [37826, 35550, 35350, 31681], [36850, 37826], [32246, 35550]],
  "Canis Major": [[30324, 32349, 33977, 34444, 33579, 30324], [34444, 35904]],
  "Canis Minor": [[36188, 37279]],
  "Ursa Major": [[54061, 53910, 58001, 59774, 54061], [59774, 62956, 65378, 67301]],
  Cassiopeia: [[746, 3179, 4427, 6686, 8886]],
  Cygnus: [[102098, 100453, 95947], [97165, 100453, 104732]],
  Scorpius: [[78820, 78401, 78265], [78401, 80112, 80763, 81266, 82396, 82514, 82729, 84143, 86228, 87073, 85927, 85696]],
};

// Columns: local east, up and south in equatorial coordinates. Holo has no seasons.
export function skyRotation(phase: number, out: Matrix3) {
  const angle = (phase + 0.25) * Math.PI * 2;
  const c = Math.cos(angle), s = Math.sin(angle);
  const a = Math.cos(LATITUDE_DEG * rad), b = Math.sin(LATITUDE_DEG * rad);
  return out.set(-s, a * c, b * c, c, a * s, b * s, 0, b, -a);
}

export type Link = [number, number];
export type Puff = { x: number; y: number; radius: number };
export type Drawing = { links: Link[]; clouds: Puff[] };

export function decodeDrawing(text: string): Drawing {
  const data = JSON.parse(text);
  if (!Array.isArray(data?.links) || !Array.isArray(data.clouds) ||
      !data.links.every((p: unknown) => Array.isArray(p) && p.length === 2 && p[0] !== p[1] && p.every(id => catalog.has(id))) ||
      !data.clouds.every((p: Puff) => p && Number.isFinite(p.x) && Number.isFinite(p.y) &&
        Math.hypot(p.x, p.y) <= 1.001 && Number.isFinite(p.radius) && p.radius > 0 && p.radius <= 0.2)) {
    throw Error("Invalid Meridian drawing");
  }
  return data;
}
