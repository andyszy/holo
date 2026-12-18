/**
 * First-person walker: everyone walks, runs, jumps and swims. Nobody flies.
 *
 * WASD to walk, Shift to run, Space to jump. The arrow keys walk too: up and
 * down go forward and back, left and right turn, so the island can be crossed
 * with the keyboard alone. Looking around is a drag on the world, with a finger
 * or the mouse (touch.ts calls lookBy); the mouse is never captured. Feet
 * follow the island's ground under gravity. Where the water is deeper than the
 * law's swim depth, the walker swims: eyes just above the surface, bobbing
 * gently, at swimming speed. Every number comes from LAWS/natural/movement.md.
 *
 * The caller supplies the time step, and the walker advances in fixed sub-steps,
 * so the same inputs and steps always give the same path.
 */
import { Euler, Vector3, type PerspectiveCamera } from "three";

import type { MovementLaw } from "../law/types";
import { insideRing, type Crossing } from "../hooks/portals";
import type { Point } from "../hooks/flight";
import { boarding, crossesCrest, footHeight, heightAt, type Surface, SWIM_EYE } from "../hooks/walkable";
import type { Surfaces } from "./surfaces";
import { type Tile, atCell, CELL, CLEAR, clearsBend, tileHeight } from "../hooks/caves";
import { MONKEYPOD_SITE } from "../hooks/terrain";
import { mulberry32 } from "./prng";

const KEYS = [
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
  "ShiftLeft",
  "ShiftRight",
] as const;
type Key = (typeof KEYS)[number];

/** How fast the left and right arrow keys turn you, in radians per second. */
const TURN = 1.9;
/** Physics sub-step, in seconds. */
const STEP = 1 / 120;
/** Height of the gentle swell bob while swimming, in metres. */
const BOB = 0.06;

export function createWalker(camera: PerspectiveCamera, law: MovementLaw, world: {
  groundHeight(x: number, z: number): number;
  passages: ReadonlyMap<string, Tile>;
  surfaces: Surfaces;
}) {
  return new Walker(camera, law, (x, z) => world.groundHeight(x, z), world.passages, world.surfaces);
}

export class Walker {
  blocked?: (x: number, z: number) => boolean;

  piloting = false;
  crossing?: Crossing;
  localTravel = false;

  finishCrossing(trip: Crossing, arrival?: Point) {
    if (this.crossing !== trip) return;
    this.crossing = undefined;
    if (!arrival || this.piloting || !this.support ||
        this.surfaces?.links.get(this.support)?.destination !== trip.destination) return;
    this.feet.copy(arrival);
    this.support = trip.destination;
    this.fromDeck = this.onGround = true;
    this.vy = 0;
    this.place();
  }
  yaw = 0;
  pitch = 0;
  /** How far a drag may tilt the view down and up, radians. The view from behind (src/world/view) narrows it. */
  pitchMin = -Math.PI / 2 + 0.01;
  pitchMax = Math.PI / 2 - 0.01;
  /** Feet position (x, ground or water level, z). */
  readonly feet = new Vector3();
  swimming = false;
  private vy = 0;
  private onGround = true;
  /** Feet on the ground: false in the air and while swimming. */
  get grounded(): boolean {
    return this.onGround && !this.swimming;
  }
  private clock = 0;
  private carry = 0;
  private readonly held = new Set<Key>();
  // Touch screens: the walking pad's push and a jump waiting for the next step.
  private padForward = 0;
  private padRight = 0;
  private jumpQueued = false;
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly move = new Vector3();
  private detach: (() => void) | null = null;
  private passage?: Tile;
  support?: string;
  private fromDeck = false;
  private boardUntil = -Infinity;
  private boarded = false;
  private surfaceNear?: number;
  get inCave() {
    return !!this.passage;
  }

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly law: MovementLaw,
    private readonly groundHeight: (x: number, z: number) => number,
    private readonly passages?: ReadonlyMap<string, Tile>,
    private readonly surfaces?: Surfaces,
  ) {}

  private resetSupport() {
    this.crossing = undefined;
    this.support = undefined;
    this.fromDeck = this.boarded = false;
    this.boardUntil = -Infinity;
  }

  /**
   * Stand on the beach facing the island with the sea behind: walk in from the
   * sea along `bearing` (radians, from +X toward +Z) to the first dry sand.
   */
  /**
   * Stand under the monkeypod's canopy: a seeded spot 6 to 10 m from the trunk
   * on its seaward side, facing the sea.
   */
  standAtArrival(seed: number): void {
    this.resetSupport();
    this.passage = undefined;
    const rand = mulberry32(seed ^ 0xa771fe);
    const site = MONKEYPOD_SITE;
    // Seaward is +Z (south) from the terrace; stay within 50 degrees of it.
    const angle = Math.PI / 2 + (rand() - 0.5) * (100 * Math.PI) / 180;
    const r = 6 + rand() * 4;
    const x = site.x + Math.cos(angle) * r;
    const z = site.z + Math.sin(angle) * r;
    this.feet.set(x, this.groundHeight(x, z), z);
    this.vy = 0;
    this.onGround = true;
    this.swimming = false;
    // Face out to sea, a little across the slope so the shore runs into view.
    const look = Math.PI / 2 + (rand() - 0.5) * 0.6;
    this.yaw = Math.atan2(-Math.cos(look), -Math.sin(look));
    this.pitch = -0.04;
    this.place();
  }

  /** Stand on the ground at (x, z), facing the point (faceX, faceZ). Used by links to a place ("go to the site"). */
  standAt(x: number, z: number, faceX: number, faceZ: number): void {
    this.resetSupport();
    this.passage = undefined;
    this.feet.set(x, Math.max(this.groundHeight(x, z), 0), z);
    this.vy = 0;
    this.onGround = true;
    this.swimming = false;
    const dx = faceX - x;
    const dz = faceZ - z;
    if (Math.hypot(dx, dz) > 1e-3) this.yaw = Math.atan2(-dx, -dz);
    this.pitch = -0.04;
    this.place();
  }

  standOnBeach(bearing: number): void {
    this.resetSupport();
    this.passage = undefined;
    const cx = Math.cos(bearing);
    const cz = Math.sin(bearing);
    let d = this.law.worldRadiusMeters * 0.5;
    while (d > 0 && this.groundHeight(cx * d, cz * d) < 0.6) d -= 0.5;
    const x = cx * d;
    const z = cz * d;
    this.feet.set(x, this.groundHeight(x, z), z);
    this.vy = 0;
    this.onGround = true;
    this.swimming = false;
    this.yaw = Math.atan2(cx, cz); // face the middle of the island
    this.pitch = 0.08;
    this.place();
  }

  /** Put the eye at `position` looking at `target` (bench views; no physics). */
  lookAt(position: Vector3, target: Vector3): void {
    this.camera.position.copy(position);
    this.feet.set(position.x, position.y - this.law.eyeHeightMeters, position.z);
    const d = target.clone().sub(position).normalize();
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
    this.applyRotation();
  }

  /**
   * Touch: how far the walking pad is pushed, each from -1 to 1. A light push
   * walks slowly, and a push to the rim runs.
   */
  setPad(forward: number, right: number): void {
    this.padForward = Math.max(-1, Math.min(1, forward));
    this.padRight = Math.max(-1, Math.min(1, right));
  }

  /** Turn and tilt the head by a drag (finger or mouse, from touch.ts), in radians. */
  lookBy(yaw: number, pitch: number): void {
    this.yaw += yaw;
    this.pitch = Math.max(this.pitchMin, Math.min(this.pitchMax, this.pitch + pitch));
    this.applyRotation();
  }

  /** Touch: jump at the next step, if the feet are on the ground. */
  jump(): void {
    this.jumpQueued = true;
  }

  /** Listen for the walking keys. */
  attach(): void {
    const onKey = (down: boolean) => (e: KeyboardEvent) => {
      if (!(KEYS as readonly string[]).includes(e.code)) return;
      // Typing in a field, or a shortcut such as Cmd+Left, is not walking.
      const t = e.target as HTMLElement | null;
      if (down && (e.metaKey || e.ctrlKey || e.altKey || t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ""))) return;
      if (down) this.held.add(e.code as Key);
      else this.held.delete(e.code as Key);
      // Space and the arrows would otherwise scroll the page or move focus.
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
    };
    const onDown = onKey(true);
    const onUp = onKey(false);
    const onBlur = () => this.held.clear();
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    this.detach = () => {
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

  /** Advance by `dt` seconds of input, in fixed sub-steps. */
  update(dt: number): void {
    if (this.piloting) {
      this.jumpQueued = false;
      this.held.clear();
      this.place();
      return;
    }
    this.carry += Math.min(Math.max(dt, 0), 0.25);
    while (this.carry >= STEP) {
      if (this.crossing) {
        this.carry = 0;
        break;
      }
      this.carry -= STEP;
      this.step(STEP);
    }
    this.place();
  }

  // A covered tile has two floors. Only crossing the daylight lip selects the lower one.
  private moveAcross(x: number, z: number) {
    if (!this.passage && this.blocked?.(x, z)) return;
    const map = this.passages!;
    const t = map.get(atCell(x, z));
    const old = this.passage;
    if (old) {
      const lip = old.cave.mouth[1] * CELL;
      if (z >= lip) {
        if (x < old.i * CELL + CLEAR || x > (old.i + 1) * CELL - CLEAR) return;
        this.passage = undefined;
      } else {
        if (!t || t.cave !== old.cave || !clearsBend(t, x, z, map)) return;
        // Leave space between the eye's near plane and walls, including inside corners.
        for (const dx of [-CLEAR, CLEAR]) for (const dz of [-CLEAR, CLEAR]) {
          if (z + dz < lip && map.get(atCell(x + dx, z + dz))?.cave !== old.cave) return;
        }
        this.passage = t;
      }
    } else if (z <= this.feet.z) {
      // Keep the near plane off the cliff, without restricting unrelated hills.
      const lip = Math.floor(this.feet.z / CELL) * CELL;
      if (z < lip + CLEAR) {
        for (let offset = -2; offset <= 2; offset++) {
          const door = map.get(atCell(x + offset * CELL, lip - CELL / 2));
          if (!door?.mouth) continue;
          if (offset !== 0) {
            if (this.groundHeight(x, lip - 0.001) > this.feet.y + 0.35) return;
          } else {
            if (x < door.i * CELL + CLEAR || x > (door.i + 1) * CELL - CLEAR) return;
            if (z < lip) {
              if (this.feet.y > tileHeight(door, x, z) + 0.15) return;
              this.passage = door;
            }
          }
          break;
        }
      }
    }
    this.feet.x = x;
    this.feet.z = z;
  }

  private step(dt: number): void {
    const law = this.law;
    const { x: oldX, z: oldZ } = this.feet;
    if (this.passage || this.passages?.size) {
      const { x, z } = this.feet;
      const here = this.passages?.get(atCell(x, z));
      // Also covers an unseen visitor, a delayed subscription or a takedown.
      if (this.passage && here !== this.passage) {
        this.passage = undefined;
        this.feet.y = this.groundHeight(x, z);
        this.vy = 0;
        this.onGround = true;
      }
    }
    const h = this.held;
    this.clock += dt;
    if (h.has("ArrowLeft")) this.yaw += TURN * dt;
    if (h.has("ArrowRight")) this.yaw -= TURN * dt;
    const sx = -Math.sin(this.yaw);
    const sz = -Math.cos(this.yaw);
    let f = 0;
    let s = 0;
    if (h.has("KeyW") || h.has("ArrowUp")) f += 1;
    if (h.has("KeyS") || h.has("ArrowDown")) f -= 1;
    if (h.has("KeyD")) s += 1;
    if (h.has("KeyA")) s -= 1;
    // Keys push all the way; the pad pushes as far as the thumb does.
    f += this.padForward;
    s += this.padRight;
    const push = Math.min(1, Math.hypot(f, s));
    // Forward is (sx, sz); right is (-sz, sx).
    this.move.set(f * sx - s * sz, 0, f * sz + s * sx);

    const padPush = Math.hypot(this.padForward, this.padRight);
    const running = h.has("ShiftLeft") || h.has("ShiftRight") || padPush > 0.92;
    const speed = this.swimming
      ? law.swimSpeedMetersPerSecond
      : running
        ? law.runSpeedMetersPerSecond
        : law.walkSpeedMetersPerSecond;
    if (this.move.lengthSq() > 0) {
      this.move.normalize().multiplyScalar(speed * push * dt);
      if (this.passages?.size) {
        this.moveAcross(this.feet.x + this.move.x, this.feet.z);
        this.moveAcross(this.feet.x, this.feet.z + this.move.z);
      } else if (this.blocked) {
        if (!this.blocked(this.feet.x + this.move.x, this.feet.z)) this.feet.x += this.move.x;
        if (!this.blocked(this.feet.x, this.feet.z + this.move.z)) this.feet.z += this.move.z;
      } else {
        this.feet.x += this.move.x;
        this.feet.z += this.move.z;
      }
    }
    const r = Math.hypot(this.feet.x, this.feet.z);
    const maxR = law.worldRadiusMeters;
    if (r > maxR) {
      this.feet.x *= maxR / r;
      this.feet.z *= maxR / r;
    }

    const { x, y, z } = this.feet;
    let ground = this.passage ? tileHeight(this.passage, x, z) : this.groundHeight(x, z);
    if (!h.has("Space")) this.boarded = false;
    const jump = (h.has("Space") && !this.boarded) || this.jumpQueued;
    this.jumpQueued = false;
    if (this.swimming && jump) this.boardUntil = this.clock + 0.3;
    const previous = this.support;
    const seam = previous && (x !== oldX || z !== oldZ) ? 0.001 : 1e-8;
    this.support = undefined;
    let ceiling = Infinity;
    if (!this.passage && this.surfaces) {
      let floor: Surface | null | undefined;
      for (const face of this.surfaces.at(x, z)) {
        if (this.swimming && (face.edge === undefined || this.clock > this.boardUntil)) continue;
        const top = this.swimming ? heightAt(face, x, z) : footHeight(face, x, z);
        if (top <= ground || top < -law.swimDepthMeters) continue;
        if (this.swimming) {
          if (-ground <= law.swimDepthMeters ||
              !boarding(face, oldX, oldZ, x, z, law.boardingReachMeters)) continue;
          this.feet.y = top;
          this.support = face.id;
          this.fromDeck = this.onGround = this.boarded = true;
          this.swimming = false;
          this.boardUntil = -Infinity;
          return;
        }
        // A rising ramp can pass the feet during this horizontal step. Never
        // catch feet already below its plane, including a newly published deck.
        if (top > y + 1e-8 && heightAt(face, oldX, oldZ, true) > y + seam) {
          if (floor === undefined && previous && this.onGround) {
            floor = this.surfaces.at(oldX, oldZ).find(f =>
              f.id === previous && Math.abs(footHeight(f, oldX, oldZ) - y) <= 1e-8) ?? null;
          }
          if (!floor || !crossesCrest(floor, face, oldX, oldZ, x, z)) {
            ceiling = Math.min(ceiling, top);
            continue;
          }
        }
        if (this.vy > 0) continue;
        ground = top;
        this.support = face.id;
      }
    }
    if (-ground > law.swimDepthMeters && (!this.fromDeck || y <= -law.swimDepthMeters)) {
      // Swimming: float with the eyes just above the water.
      this.fromDeck = false;
      this.swimming = true;
      this.vy = 0;
      this.onGround = false;
      this.feet.y = SWIM_EYE - law.eyeHeightMeters;
      return;
    }
    if (this.swimming) {
      // Back in standing depth: find your feet.
      this.swimming = false;
      this.feet.y = Math.max(this.feet.y, ground);
    }
    if (this.onGround && jump) {
      if (this.support) this.fromDeck = true;
      this.vy = Math.sqrt(2 * law.gravityMetersPerSecondSquared * law.jumpHeightMeters);
      this.onGround = false;
    }
    this.vy -= law.gravityMetersPerSecondSquared * dt;
    this.feet.y += this.vy * dt;
    if (this.vy > 0 && this.feet.y >= ceiling) {
      this.feet.y = y;
      this.vy = 0;
    }
    if (this.passage) {
      const limit = ground + 0.15;
      if (this.feet.y > limit) {
        this.feet.y = limit;
        this.vy = 0;
      }
    }
    if (this.feet.y <= ground) {
      this.feet.y = ground;
      this.vy = 0;
      this.onGround = true;
    } else if (this.onGround && this.feet.y - ground < 0.35 && this.vy <= 0) {
      // Walking down a slope: stay on it rather than skipping off.
      this.feet.y = ground;
      this.vy = 0;
    } else {
      this.onGround = false;
    }
    if (!this.onGround) this.support = undefined;
    else this.fromDeck = !!this.support;
    if (previous && previous === this.support && this.surfaces?.links.size) {
      const link = this.surfaces.links.get(previous);
      if (link && insideRing(this.feet, link.center)) {
        const outside = { x: oldX, y, z: oldZ };
        if (!insideRing(outside, link.center)) {
          this.crossing = { outside, destination: link.destination };
          if (this.localTravel) this.finishCrossing(this.crossing, link.arrival);
        }
      }
    }
  }

  /** Put the camera at the eye. */
  private place(): void {
    if (this.passage && this.surfaceNear === undefined) {
      this.surfaceNear = this.camera.near;
      this.camera.near = 0.035;
      this.camera.updateProjectionMatrix();
    } else if (!this.passage && this.surfaceNear !== undefined) {
      this.camera.near = this.surfaceNear;
      this.surfaceNear = undefined;
      this.camera.updateProjectionMatrix();
    }
    let bob = this.swimming ? BOB * Math.sin(this.clock * 1.7) + 0.5 * BOB * Math.sin(this.clock * 2.9 + 1) : 0;
    if (this.swimming && this.passage) {
      const depth = -tileHeight(this.passage, this.feet.x, this.feet.z);
      const float = Math.min(1, (depth - this.law.swimDepthMeters) / 0.25);
      bob = bob * float * 0.3 + (1 - float) * (this.law.eyeHeightMeters - this.law.swimDepthMeters - SWIM_EYE);
    }
    this.camera.position.set(this.feet.x, this.feet.y + this.law.eyeHeightMeters + bob, this.feet.z);
    this.applyRotation();
  }
}
