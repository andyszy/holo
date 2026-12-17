import type { MeshFeature, MeshRequest, CheckedFace } from "../hooks/gameplay";
import type { MeshData } from "../hooks/mesh";
import type { ResolvedObject } from "../hooks/placement";
import { rotate, type Vec3 } from "../hooks/plan";
import type { BuildingLaw, MovementLaw } from "../law/types";
import { rgbPng } from "./caveSection";
import { reviewMesh } from "./gameplay";

function meshVertex(mesh: MeshData, object: Pick<ResolvedObject, "scale" | "position" | "rotation">) {
  return (index: number): Vec3 => {
    if (!Number.isSafeInteger(index) || index < 0 || index >= mesh.indices.length) throw Error("Invalid mesh index.");
    const i = 3 * mesh.indices[index]!;
    const k = object.scale;
    const p = rotate([mesh.positions[i]! * k, mesh.positions[i + 1]! * k, mesh.positions[i + 2]! * k], object.rotation);
    return [p[0] + object.position[0], p[1] + object.position[1], p[2] + object.position[2]];
  };
}

/** A prompt to consider intent, never an automatic mark. Ignore small details
 * and count projected area so a deck made of many planks also gets reviewed. */
export function reviewUnmarked(mesh: MeshData, object: ResolvedObject, law: BuildingLaw) {
  const vertex = meshVertex(mesh, object);
  const area = new Map<number, number>();
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
    const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
    const u = c[0] - a[0], v = c[1] - a[1], w = c[2] - a[2];
    const up = z * u - x * w;
    if (up < 0.02 || Math.hypot(y * w - z * v, x * v - y * u) > law.maxWalkableGrade * up) continue;
    const band = Math.floor((a[1] + b[1] + c[1]) / 3);
    const total = (area.get(band) ?? 0) + up / 2;
    area.set(band, total);
    if (total >= 1) {
      const moving = object.instances || Object.values(object.materials).some(g => g.out.displacement !== undefined);
      return `At least 1 m² of upward faces near y=${band} to ${band + 1} m, but no foot support. If people should walk here, ${moving ? "separate the floor into a stationary, non-instanced mesh without displacement and " : ""}mark only the intended triangles with walkable. Leave roofs and details unmarked.`;
    }
  }
}

/** Derive the recorded geometry here, never from a request or a renderer's result. */
export function inspectFeature(request: MeshRequest, mesh: MeshData,
  object: Pick<ResolvedObject, "scale" | "position" | "rotation" | "instances" | "bounds">, building: BuildingLaw, movement: MovementLaw):
  { feature: MeshFeature; png: Uint8Array } | { problem: string } {
  const { kind, faces } = request;
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(kind) || ["constructor", "prototype", "section", "front", "right", "iso", "top"].includes(kind) ||
      !Array.isArray(faces) || faces.length > 1024 || object.instances) return { problem: "Invalid mesh feature or unsupported instances." };
  const triangles = mesh.indices.length / 3;
  const vertex = meshVertex(mesh, object);
  const checked: CheckedFace[] = [];
  for (const { face, edge } of faces) {
    if (!Number.isSafeInteger(face) || face < 0 || face >= triangles || (edge !== undefined && ![0, 1, 2].includes(edge)))
      return { problem: `Invalid triangle ${face} or edge.` };
    const start = face * 3, offset = edge ?? 0;
    checked.push({ face, ...(edge === undefined ? {} : { edge }),
      a: vertex(start + offset), b: vertex(start + (offset + 1) % 3), c: vertex(start + (offset + 2) % 3) });
  }
  const feature = { kind, faces: checked };
  const input = structuredClone({ feature, bounds: object.bounds, triangles, building, movement });
  const review = reviewMesh({ ...input, vertex });
  if ("problem" in review) return { problem: review.problem };
  const size = 512, stride = 3 * size;
  if (!(review.rgb instanceof Uint8Array) || review.rgb.length !== size * stride) return { problem: "Expected a 512 by 512 RGB preview." };
  const image = Buffer.alloc(size * (stride + 1));
  for (let i = 0; i < size; i++) image.set(review.rgb.subarray(i * stride, (i + 1) * stride), i * (stride + 1) + 1);
  return { feature, png: rgbPng(size, size, image) };
}
