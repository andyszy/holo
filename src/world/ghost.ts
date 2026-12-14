/**
 * Ghost camera: pointer-lock mouse look, WASD to move, Space and Shift to rise
 * and sink. A ghost floats freely but stays above the ground and the sea floor,
 * below the ceiling, and inside the world's radius. All limits come from
 * LAWS/natural/movement.md. The caller supplies the time step.
 */
import { Euler, Vector3, type PerspectiveCamera } from "three";

import type { MovementLaw } from "@/law/types";

const KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ShiftLeft", "ShiftRight"] as const;
type Key = (typeof KEYS)[number];

/** How far above the ground a ghost's eye stays, in meters. */
const EYE_CLEARANCE = 1.7;

export class GhostControls {
  yaw = 0;
  pitch = 0;
  private readonly held = new Set<Key>();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly move = new Vector3();
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private detach: (() => void) | null = null;

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly law: MovementLaw,
    private readonly groundHeight: (x: number, z: number) => number,
  ) {}

  /** Point the camera from `position` toward `target`. */
  lookAt(position: Vector3, target: Vector3): void {
    this.camera.position.copy(position);
    const d = target.clone().sub(position).normalize();
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
    this.applyRotation();
  }

  attach(element: HTMLElement): void {
    const onClick = () => {
      if (document.pointerLockElement !== element) void element.requestPointerLock();
    };
    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== element) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch -= e.movementY * 0.0022;
      this.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.pitch));
      this.applyRotation();
    };
    const onKey = (down: boolean) => (e: KeyboardEvent) => {
      if (!(KEYS as readonly string[]).includes(e.code)) return;
      if (down) this.held.add(e.code as Key);
      else this.held.delete(e.code as Key);
      if (e.code === "Space") e.preventDefault();
    };
    const onDown = onKey(true);
    const onUp = onKey(false);
    const onBlur = () => this.held.clear();
    element.addEventListener("click", onClick);
    document.addEventListener("mousemove", onMouseMove);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    this.detach = () => {
      element.removeEventListener("click", onClick);
      document.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }

  dispose(): void {
    this.detach?.();
    this.detach = null;
  }

  private applyRotation(): void {
    this.euler.set(this.pitch, this.yaw, 0);
    this.camera.quaternion.setFromEuler(this.euler);
  }

  /** Move by one step of `dt` seconds, then enforce the movement law. */
  update(dt: number): void {
    const h = this.held;
    this.forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.move.set(0, 0, 0);
    if (h.has("KeyW")) this.move.add(this.forward);
    if (h.has("KeyS")) this.move.sub(this.forward);
    if (h.has("KeyD")) this.move.add(this.right);
    if (h.has("KeyA")) this.move.sub(this.right);
    if (h.has("Space")) this.move.y += 1;
    if (h.has("ShiftLeft") || h.has("ShiftRight")) this.move.y -= 1;
    if (this.move.lengthSq() > 0) {
      this.move.normalize().multiplyScalar(this.law.ghostSpeedMetersPerSecond * Math.min(dt, 0.1));
      this.camera.position.add(this.move);
    }
    this.clamp();
  }

  /** Keep the camera where the law allows a ghost to be. */
  clamp(): void {
    const p = this.camera.position;
    const r = Math.hypot(p.x, p.z);
    const maxR = this.law.worldRadiusMeters;
    if (r > maxR) {
      p.x *= maxR / r;
      p.z *= maxR / r;
    }
    const floor = Math.max(this.law.lowestHeightMeters, this.groundHeight(p.x, p.z) + EYE_CLEARANCE);
    p.y = Math.min(Math.max(p.y, floor), this.law.highestHeightMeters);
  }
}
