/**
 * Refresh the public standing-mesh envelopes separately from the offline tests:
 *   pnpm exec tsx scripts/clearance-snapshot.ts
 *   pnpm exec vitest run tests/noeul-clearance.test.ts
 * Review the fixture diff. Never store signed GLB URLs or copy the conflict list into it.
 * HOLO_STRICT_CLEARANCE=1 reports even baseline conflicts as failures; use an object
 * ID instead of 1 to require clearance for just that object plus all new conflicts.
 * Remove cleared copy indices from tests/noeul-existing.json when landing a fix.
 * A hit is a review signal: a public mesh envelope (not the GLB itself) touches
 * native triangles or its centre is blocked at walking height. Carved terrain is
 * not a standing mesh; temporary sand is included as of the capture, not test time.
 */
import { writeFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import { buildEnvelope } from "../src/hooks/placement";
import type { Instance, Vec3 } from "../src/hooks/plan";

function vec(values: number[]): Vec3 {
  if (values.length !== 3 || !values.every(Number.isFinite)) throw Error("Invalid world coordinates");
  return [values[0]!, values[1]!, values[2]!];
}

const page = await fetch("https://holo.build/", { credentials: "omit", redirect: "error" });
const cloud = page.headers.get("content-security-policy")?.match(/https:\/\/[\w-]+\.convex\.cloud\b/)?.[0];
if (!page.ok || !cloud) throw Error("Cannot identify Holo's public deployment");
const rows = await new ConvexHttpClient(cloud).query(api.world.objects, { reality: "main" });
const now = Date.now();
const envelopes = [];
for (const row of rows) {
  if (row.visibility !== "public") throw Error("Expected an anonymous public snapshot");
  if (("carved" in row && row.carved) || (row.expiresAt !== null && row.expiresAt <= now)) continue;
  const { mesh, position: { x, y, z } } = row;
  if (!mesh) throw Error(`Missing mesh: ${row.id}`);
  const copies: (Instance | null)[] = row.instances ?? [null];
  const boxes = copies.map((copy, i) => {
    const { bounds } = buildEnvelope(
      { ...mesh, min: vec(mesh.min), max: vec(mesh.max) },
      { position: [x, y, z], rotation: vec(row.rotation), scale: row.scale, instances: copy ? [copy] : undefined },
      i === 0 ? row.plaque : null, row.materials,
    );
    // Round outwards to millimetres. Keep the gaps between sparse instances clear.
    return [...vec(bounds.min).map(n => Math.floor(n * 1000)), ...vec(bounds.max).map(n => Math.ceil(n * 1000))];
  });
  envelopes.push({
    id: row.id, revision: row.updatedBy ?? row.createdBy, name: row.name,
    boxes,
  });
}
if (!envelopes.length) throw Error("Empty public snapshot");
const lines = envelopes.map(({ boxes, ...info }) => {
  const copies = boxes.map(box => JSON.stringify(box));
  const body = copies.length === 1 ? copies[0] : `\n    ${copies.join(",\n    ")}\n  `;
  return `  ${JSON.stringify(info).slice(0, -1)},"boxes":[${body}]}`;
});
writeFileSync(new URL("../tests/noeul-standing.json", import.meta.url), `[\n${lines.join(",\n")}\n]\n`);
console.log(`Saved ${lines.length} public mesh envelopes at ${new Date(now).toISOString()}`);
