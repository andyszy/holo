/**
 * The mark on an inspected object: thin white brackets at the corners of its
 * own box, turned and scaled with it. One line draw of 48 points while a card
 * is open; nothing in the scene, and no work at all, while none is.
 */
import { BufferGeometry, Float32BufferAttribute, LineSegments, Matrix4, type Box3, type Object3D } from "three";
import { LineBasicNodeMaterial } from "three/webgpu";

/** How much of each edge a bracket covers, from its corner. */
const SHARE = 0.2;
/** The brackets stand this far outside the box, as a share of its size, so they clear the surface. */
const PAD = 0.04;

/** Line segments (pairs of points, x y z each) for brackets at the eight corners of `box`. */
export function bracketSegments(box: Box3): Float32Array {
  const size = box.max.clone().sub(box.min);
  const pad = size.clone().multiplyScalar(PAD).addScalar(0.02);
  const lo = box.min.clone().sub(pad);
  const hi = box.max.clone().add(pad);
  const len = [hi.x - lo.x, hi.y - lo.y, hi.z - lo.z].map((l) => l * SHARE);
  const out: number[] = [];
  for (const x of [lo.x, hi.x]) {
    for (const y of [lo.y, hi.y]) {
      for (const z of [lo.z, hi.z]) {
        const sx = x === lo.x ? 1 : -1;
        const sy = y === lo.y ? 1 : -1;
        const sz = z === lo.z ? 1 : -1;
        out.push(x, y, z, x + sx * len[0]!, y, z);
        out.push(x, y, z, x, y + sy * len[1]!, z);
        out.push(x, y, z, x, y, z + sz * len[2]!);
      }
    }
  }
  return new Float32Array(out);
}

export class Highlight {
  private lines: LineSegments | null = null;
  private material: LineBasicNodeMaterial | null = null;

  constructor(private readonly parent: Object3D) {}

  /** Mark the box `box`, given in the space that `matrixWorld` takes to the world. */
  show(box: Box3, matrixWorld: Matrix4): void {
    this.hide();
    if (box.isEmpty()) return;
    this.material ??= new LineBasicNodeMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(bracketSegments(box), 3));
    const lines = new LineSegments(geometry, this.material);
    lines.name = "Inspected";
    lines.matrixAutoUpdate = false;
    lines.matrix.copy(matrixWorld);
    lines.castShadow = false;
    lines.receiveShadow = false;
    lines.renderOrder = 10;
    this.parent.add(lines);
    lines.updateMatrixWorld(true);
    this.lines = lines;
  }

  hide(): void {
    if (!this.lines) return;
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    this.lines = null;
  }

  dispose(): void {
    this.hide();
    this.material?.dispose();
    this.material = null;
  }
}
