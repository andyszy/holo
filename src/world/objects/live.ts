/**
 * The live object source: what the server says stands in the world, turned
 * into what the objects layer draws. Everything here is data. A material is
 * a validated graph, a plaque is plain text, a mesh is a GLB the server made.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from "three";

import type { MaterialGraph } from "@/hooks/materials";
import { portalKind } from "@/hooks/portals";
import { watchDraft, watchObjects, watchSites, worldTime, type Draft, type WorldObject } from "@/net";
import type { ObjectSource } from "./source";
import type { Drawable, PlaqueSpec, Site, Vec3 } from "./types";

type V3 = [number, number, number];

/** The law's rotation: Euler radians applied X, then Y, then Z (src/hooks/plan.ts). */
function quaternionOf(rotation: V3 | undefined | null): [number, number, number, number] {
  const r = rotation ?? [0, 0, 0];
  const q = new Quaternion().setFromEuler(new Euler(r[0], r[1], r[2], "ZYX"));
  return [q.x, q.y, q.z, q.w];
}

interface InstanceRow {
  position: V3;
  rotation?: V3;
  scale?: number;
}

/** Per-instance matrices in the object's own space, 16 floats each, column-major. */
function instanceMatrices(rows: unknown): Float32Array | undefined {
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const out = new Float32Array(rows.length * 16);
  const m = new Matrix4();
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  const e = new Euler();
  (rows as InstanceRow[]).forEach((row, i) => {
    const r = row.rotation ?? [0, 0, 0];
    const k = row.scale ?? 1;
    p.set(row.position[0], row.position[1], row.position[2]);
    q.setFromEuler(e.set(r[0], r[1], r[2], "ZYX"));
    s.set(k, k, k);
    m.compose(p, q, s).toArray(out, i * 16);
  });
  return out;
}

interface PlaqueRow {
  text: string;
  position: V3;
  rotation?: V3;
  width: number;
  height: number;
}

function plaqueOf(row: unknown): PlaqueSpec | undefined {
  if (!row || typeof row !== "object") return undefined;
  const p = row as PlaqueRow;
  if (typeof p.text !== "string") return undefined;
  return { text: p.text, width: p.width, height: p.height, style: "bronze", position: p.position, rotationY: p.rotation?.[1] ?? 0 };
}

function drawableOf(o: {
  feature?: import("../../hooks/gameplay").MeshFeature;
  id: string;
  meshUrl: string | null;
  materials: unknown;
  position: V3;
  rotation: V3;
  scale: number;
  instances: unknown;
  plaque: unknown;
}): Drawable | null {
  if (!o.meshUrl) return null;
  return {
    id: o.id,
    walkable: o.feature && (o.feature.kind === "walkable" || portalKind(o.feature.kind)) ? o.feature.faces : undefined,
    meshUrl: o.meshUrl,
    slots: (o.materials ?? {}) as Record<string, MaterialGraph>,
    position: o.position,
    quaternion: quaternionOf(o.rotation),
    scale: o.scale,
    instances: instanceMatrices(o.instances),
    plaque: plaqueOf(o.plaque),
  };
}

function fromWorld(o: WorldObject): Drawable | null {
  if ("carved" in o && o.carved) return { id: o.id, cave: o.data, slots: {}, position: [o.position.x, o.position.y, o.position.z] };
  const d = drawableOf({ ...o, position: [o.position.x, o.position.y, o.position.z] as Vec3, rotation: o.rotation as V3 });
  if (d && "motion" in o && o.motion && !o.motion.blocked) {
    d.motion = o.motion;
    d.rotationY = o.rotation[1] ?? 0;
    d.revision = o.updatedBy;
  }
  if (d && "feature" in o && !o.motion && o.visibility === "public" && o.owner.kind === "citizen" && o.feature && portalKind(o.feature.kind))
    d.portal = `${o.owner.id}:${o.feature.kind}`;
  return d;
}

function fromDraft(draft: Draft): Drawable[] {
  const out: Drawable[] = [];
  draft.objects.forEach((o, i) => {
    if (o.cave) return out.push({ id: `${draft.id}:${i}`, cave: o.cave, slots: {}, position: o.position });
    const d = drawableOf({ ...o, id: `${draft.id}:${i}`, materials: o.materials });
    if (d) out.push(d);
  });
  return out;
}

/** The world as the server has it. Sand that has passed its time is left out. */
export const liveSource: ObjectSource = {
  watchObjects(cb) {
    let rows: WorldObject[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const push = () => {
      if (timer) clearTimeout(timer);
      const now = worldTime() * 1000;
      const standing = rows.filter((o) => o.expiresAt === null || o.expiresAt > now);
      cb(standing.map(fromWorld).filter((d): d is Drawable => d !== null));
      // Sand washes away on time even if nothing else changes.
      const next = Math.min(...standing.map((o) => o.expiresAt ?? Infinity));
      if (Number.isFinite(next)) timer = setTimeout(push, Math.min(Math.max(next - now, 0) + 500, 2 ** 31 - 1));
    };
    const stop = watchObjects((list) => {
      rows = list;
      push();
    });
    return () => {
      if (timer) clearTimeout(timer);
      stop();
    };
  },

  watchSites(cb) {
    return watchSites((list) => {
      const now = worldTime() * 1000;
      cb(
        list
          .filter((s) => s.expiresAt > now)
          .map(
            (s): Site => ({
              id: s.id,
              position: [s.x, 0, s.z],
              radius: s.radius,
              title: s.title,
              builderName: s.by,
              etaMinutes: s.etaMinutes,
              startedAt: s.startedAt / 1000,
            }),
          ),
      );
    });
  },

  watchDraft(id, cb) {
    return watchDraft(id, (draft) => cb(draft ? fromDraft(draft) : null));
  },
};

/** A draft handed over as data (the `holo preview` command passes one in), as drawables. */
export function draftDrawables(draft: Draft): Drawable[] {
  return fromDraft(draft);
}
