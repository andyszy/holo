
/**
 * GLB in and out for the checked mesh (src/hooks/mesh.ts). `readGlb` turns a
 * recipe engine's glTF binary into one merged MeshData (Y-up metres, one group
 * per material slot); `writeGlb` writes the world's own GLB from a MeshData:
 * one mesh, one primitive per slot, each slot a material named after it.
 */
import { type MeshData, type MeshGroup, meshProblem } from "../hooks/mesh";

interface Gltf {
  nodes?: { mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }[];
  scenes?: { nodes?: number[] }[];
  scene?: number;
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials?: { name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function slotName(raw: string | undefined): string {
  const s = (raw ?? "default").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  const named = /^[a-z]/.test(s) ? s : `m-${s || "default"}`;
  return named.slice(0, 32);
}

function readAccessor(json: Gltf, bin: Uint8Array, index: number): number[] {
  const acc = json.accessors?.[index];
  if (!acc) throw new Error("The mesh refers to a missing accessor.");
  const n = COMPONENTS[acc.type] ?? 1;
  const out = new Array<number>(acc.count * n);
  if (acc.bufferView === undefined) return out.fill(0);
  const view = json.bufferViews![acc.bufferView]!;
  const size = acc.componentType === 5126 || acc.componentType === 5125 ? 4 : acc.componentType === 5123 || acc.componentType === 5122 ? 2 : 1;
  const stride = view.byteStride ?? size * n;
  const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    for (let k = 0; k < n; k++) {
      const at = base + i * stride + k * size;
      let v: number;
      switch (acc.componentType) {
        case 5126: v = dv.getFloat32(at, true); break;
        case 5125: v = dv.getUint32(at, true); break;
        case 5123: v = dv.getUint16(at, true); if (acc.normalized) v /= 65535; break;
        case 5121: v = dv.getUint8(at); if (acc.normalized) v /= 255; break;
        case 5122: v = dv.getInt16(at, true); if (acc.normalized) v = Math.max(v / 32767, -1); break;
        default: v = dv.getInt8(at); if (acc.normalized) v = Math.max(v / 127, -1);
      }
      out[i * n + k] = v;
    }
  }
  return out;
}

type Mat4 = number[];
const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}

function trs(node: NonNullable<Gltf["nodes"]>[number]): Mat4 {
  if (node.matrix?.length === 16) return node.matrix;
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, 2 * (x! * y! + z! * w!) * sx!, 2 * (x! * z! - y! * w!) * sx!, 0,
    2 * (x! * y! - z! * w!) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, 2 * (y! * z! + x! * w!) * sy!, 0,
    2 * (x! * z! + y! * w!) * sz!, 2 * (y! * z! - x! * w!) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ];
}

function chunks(glb: Uint8Array) {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (glb.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("The recipe engine did not return a GLB.");
  const jsonLength = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as Gltf;
  const binStart = 20 + jsonLength;
  const bin = binStart + 8 <= glb.byteLength ? glb.subarray(binStart + 8, binStart + 8 + dv.getUint32(binStart, true)) : new Uint8Array();
  return { json, bin };
}

/** Only for writeGlb output. Preserve shared vertices and raw attributes;
 * importing as a recipe would bake in preview colours and renormalize normals. */
export function readStoredMesh(glb: Uint8Array): MeshData {
  const { json, bin } = chunks(glb);
  const primitives = json.meshes![0]!.primitives;
  const attrs = primitives[0]!.attributes;
  const floats = (index: number) => new Float32Array(readAccessor(json, bin, index));
  const indices: number[] = [];
  const groups = primitives.map(p => {
    const start = indices.length;
    for (const i of readAccessor(json, bin, p.indices!)) indices.push(i);
    return { slot: json.materials![p.material!]!.name!, start, count: indices.length - start };
  });
  return {
    positions: floats(attrs.POSITION!), normals: floats(attrs.NORMAL!),
    colors: attrs.COLOR_0 === undefined ? null : floats(attrs.COLOR_0),
    uvs: attrs.TEXCOORD_0 === undefined ? null : floats(attrs.TEXCOORD_0),
    indices: new Uint32Array(indices), groups,
  };
}

/** Parse a GLB and merge every mesh node into one MeshData, grouped by material name. */
export function readGlb(glb: Uint8Array): MeshData {
  const { json, bin } = chunks(glb);

  const bySlot = new Map<string, { p: number[]; n: number[]; uv: number[]; c: number[]; i: number[] }>();
  let anyUv = false;
  let anyColor = false;
  const visit = (index: number, parent: Mat4) => {
    const node = json.nodes?.[index];
    if (!node) return;
    const m = mul(parent, trs(node));
    if (node.mesh !== undefined) {
      for (const prim of json.meshes?.[node.mesh]?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
        const mat = prim.material !== undefined ? json.materials?.[prim.material] : undefined;
        const slot = slotName(mat?.name);
        const base = mat?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
        const pos = readAccessor(json, bin, prim.attributes.POSITION);
        const count = pos.length / 3;
        const nrm = prim.attributes.NORMAL !== undefined ? readAccessor(json, bin, prim.attributes.NORMAL) : null;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(json, bin, prim.attributes.TEXCOORD_0) : null;
        const colAcc = prim.attributes.COLOR_0;
        const col = colAcc !== undefined ? readAccessor(json, bin, colAcc) : null;
        const colN = colAcc !== undefined ? (COMPONENTS[json.accessors![colAcc]!.type] ?? 3) : 3;
        const idx = prim.indices !== undefined ? readAccessor(json, bin, prim.indices) : Array.from({ length: count }, (_, k) => k);
        if (uv) anyUv = true;
        if (col || base.slice(0, 3).some((v) => v !== 1)) anyColor = true;
        let g = bySlot.get(slot);
        if (!g) bySlot.set(slot, (g = { p: [], n: [], uv: [], c: [], i: [] }));
        const offset = g.p.length / 3;
        for (let v = 0; v < count; v++) {
          const x = pos[v * 3]!, y = pos[v * 3 + 1]!, z = pos[v * 3 + 2]!;
          g.p.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
          if (nrm) {
            const a = nrm[v * 3]!, b = nrm[v * 3 + 1]!, c = nrm[v * 3 + 2]!;
            const nx = m[0]! * a + m[4]! * b + m[8]! * c, ny = m[1]! * a + m[5]! * b + m[9]! * c, nz = m[2]! * a + m[6]! * b + m[10]! * c;
            const l = Math.hypot(nx, ny, nz) || 1;
            g.n.push(nx / l, ny / l, nz / l);
          } else g.n.push(0, 1, 0);
          g.uv.push(uv ? uv[v * 2]! : 0, uv ? uv[v * 2 + 1]! : 0);
          const r = col ? col[v * colN]! : 1, gg = col ? col[v * colN + 1]! : 1, b2 = col ? col[v * colN + 2]! : 1;
          g.c.push(r * base[0]!, gg * base[1]!, b2 * base[2]!);
        }
        for (const k of idx) g.i.push(k + offset);
      }
    }
    for (const child of node.children ?? []) visit(child, m);
  };
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? (json.nodes ?? []).map((_, k) => k);
  for (const r of roots) visit(r, IDENTITY);

  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  const groups: MeshGroup[] = [];
  for (const [slot, g] of bySlot) {
    if (g.i.length === 0) continue;
    const offset = positions.length / 3;
    for (const v of g.p) positions.push(v);
    for (const v of g.n) normals.push(v);
    for (const v of g.uv) uvs.push(v);
    for (const v of g.c) colors.push(v);
    groups.push({ slot, start: indices.length, count: g.i.length });
    for (const k of g.i) indices.push(k + offset);
  }
  const mesh: MeshData = {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: anyUv ? new Float32Array(uvs) : null,
    colors: anyColor ? new Float32Array(colors) : null,
    indices: new Uint32Array(indices),
    groups,
  };
  const problem = meshProblem(mesh);
  if (problem) throw new Error(problem);
  return mesh;
}

/** Write a MeshData as a GLB. `slotColors` gives each slot's material a preview base colour. */
export function writeGlb(mesh: MeshData, name: string, slotColors: Record<string, [number, number, number]> = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  let length = 0;
  const views: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = [];
  const accessors: Record<string, unknown>[] = [];
  const add = (bytes: Uint8Array, target?: number) => {
    const pad = (4 - (length % 4)) % 4;
    if (pad) {
      parts.push(new Uint8Array(pad));
      length += pad;
    }
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    parts.push(bytes);
    length += bytes.byteLength;
    return views.length - 1;
  };
  const u8 = (a: Float32Array | Uint32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const vertexCount = mesh.positions.length / 3;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, mesh.positions[i]!);
    max[i % 3] = Math.max(max[i % 3]!, mesh.positions[i]!);
  }
  accessors.push({ bufferView: add(u8(mesh.positions), 34962), componentType: 5126, count: vertexCount, type: "VEC3", min, max });
  const attributes: Record<string, number> = { POSITION: 0 };
  accessors.push({ bufferView: add(u8(mesh.normals), 34962), componentType: 5126, count: vertexCount, type: "VEC3" });
  attributes.NORMAL = 1;
  if (mesh.uvs) {
    accessors.push({ bufferView: add(u8(mesh.uvs), 34962), componentType: 5126, count: vertexCount, type: "VEC2" });
    attributes.TEXCOORD_0 = accessors.length - 1;
  }
  if (mesh.colors) {
    accessors.push({ bufferView: add(u8(mesh.colors), 34962), componentType: 5126, count: vertexCount, type: "VEC3" });
    attributes.COLOR_0 = accessors.length - 1;
  }
  const indexView = add(u8(mesh.indices), 34963);
  const materials = mesh.groups.map((g) => ({
    name: g.slot,
    pbrMetallicRoughness: { baseColorFactor: [...(slotColors[g.slot] ?? [0.8, 0.8, 0.8]), 1], metallicFactor: 0, roughnessFactor: 0.8 },
    doubleSided: true,
  }));
  const primitives = mesh.groups.map((g, k) => {
    accessors.push({ bufferView: indexView, byteOffset: g.start * 4, componentType: 5125, count: g.count, type: "SCALAR" });
    return { attributes, indices: accessors.length - 1, material: k, mode: 4 };
  });
  const json = {
    asset: { version: "2.0", generator: "holo" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives }],
    materials,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: length }],
  };
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  if (jsonPad) {
    const padded = new Uint8Array(jsonBytes.byteLength + jsonPad).fill(0x20);
    padded.set(jsonBytes);
    jsonBytes = padded;
  }
  const binPad = (4 - (length % 4)) % 4;
  const binLength = length + binPad;
  const total = 12 + 8 + jsonBytes.byteLength + 8 + binLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  let at = 20 + jsonBytes.byteLength;
  dv.setUint32(at, binLength, true);
  dv.setUint32(at + 4, 0x004e4942, true);
  at += 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
