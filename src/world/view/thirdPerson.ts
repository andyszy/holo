/**
 * Where the eye is: your own eyes (first person) or behind and a little above
 * your own figure (third person). The walker moves you exactly as before; this
 * only places the camera after it, once a frame, in the world's loop.
 *
 *   const view = new ViewRig(camera, walker, ground, "first");
 *   ...every frame, after walker.update(dt): view.update(dt);
 *   view.setMode("third");     // eases there
 *   view.heading;              // the way your figure faces: what presence sends
 *   view.own;                  // your figure, for People.ts (own.ts)
 *
 * In third person the walker's yaw and pitch are the camera's orbit around
 * your head, so a drag swings the camera round you and W walks away from it.
 * Your figure keeps its own heading: standing still it does not turn with
 * the camera, so you can look at your own face; walking, it turns smoothly to
 * face the way it goes, and the camera eases back in behind (unless you are
 * dragging). When the ground would come between the camera and your head,
 * the camera first rises a little over it, then is pulled in toward your head
 * (your figure fades if it comes very close). It rises to stay above the sea,
 * waves and all.
 *
 * Every height here is a share of the people look's stature, and a swimmer's
 * head rides the look's own swim lift (`fit`, from People.ts), so a new look
 * needs no retuning.
 *
 * HARDEN LATER: the camera passes through what citizens have built. The
 * objects layer keeps a box round each build, but a box round a tree holds
 * its whole canopy, so pulling in against boxes would yank the camera in
 * under every built tree. A fair test needs the line from head to camera
 * tested against the builds' meshes (pick.ts can), at a rate that fits the
 * frame budget.
 */
import { Euler, Quaternion, Vector3, type PerspectiveCamera } from "three";

import type { OwnBody } from "@/world/people/own";
import type { Walker } from "@/world/walker";
import {
  AIM_BELOW_SHARE,
  DEFAULT_PITCH,
  DEFAULT_STATURE,
  PITCH_MAX,
  PITCH_MIN,
  PIVOT_SHARE,
  SEA_CLEARANCE,
  backDirection,
  clearDistance,
  clampPitch,
  ease,
  easeAngle,
  followWeight,
  frameDistance,
  headingOf,
  pitchOverFloor,
  wrapAngle,
} from "./orbit";
import type { ViewMode } from "./viewChoice";

/** Seconds a switch between the views takes. */
const SWITCH_SECONDS = 0.55;
/** Your figure turns toward the way it walks at this rate (per second). */
const TURN_RATE = 9;
/** The camera swings back behind you at this rate: most of the way in about a second. */
const FOLLOW_RATE = 2.6;
/** After a drag, the camera stays where it was put this long before it follows again. */
const DRAG_HOLD_SECONDS = 1.2;
/** Faster than this (metres a second, across the ground) counts as walking. */
const WALKING_SPEED = 0.35;
/** A step longer than this in one frame is a jump to a new place ("Go to the site"). */
const TELEPORT_METRES = 3;
/** The camera comes in toward the head this fast (blocked) and goes back out this fast (clear). */
const IN_RATE = 22;
const OUT_RATE = 2.5;
/** Over a slope behind, the camera tries rising in steps of this much pitch, up to this much, and eases to it at this rate. */
const RISE_STEP = 0.15;
const RISE_MAX = 0.6;
const RISE_RATE = 5;
/** Your figure fades out when the camera is pulled this close to the head. */
const FADE_NEAR = 0.95;
const FADE_FAR = 1.35;

export class ViewRig {
  mode: ViewMode;
  /** The way your figure faces. In first person, the way you look. */
  heading: number;
  readonly own: OwnBody;
  /** The camera's distance from the head now, after pull-in (third person). */
  distance = 0;
  private fpPitch: number;
  private tpPitch = DEFAULT_PITCH;
  private blend = 1;
  private readonly fromPos = new Vector3();
  private readonly fromQuat = new Quaternion();
  private readonly toPos = new Vector3();
  private readonly toQuat = new Quaternion();
  private readonly aim = new Vector3();
  private readonly back = { x: 0, y: 0, z: 0 };
  private readonly up = new Vector3(0, 1, 0);
  private readonly lastFeet = new Vector3();
  private pivotY = 0;
  /** Extra downward pitch, eased, that lifts the camera over a slope behind. */
  private rise = 0;
  private swim = 0;
  private sinceDrag = Infinity;
  private started = false;
  private readonly look = new Vector3();
  private readonly eye = new Vector3();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private stature = DEFAULT_STATURE;
  private swimLift = 0;
  /** The sea's surface the camera keeps above: the higher of the water at the feet and under the camera. */
  private seaTop = 0;

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly walker: Walker,
    private readonly ground: (x: number, z: number) => number,
    mode: ViewMode = "first",
    /** The sea's surface at (x, z) with its waves; a flat sea at 0 if not given. */
    private readonly sea: (x: number, z: number) => number = () => 0,
  ) {
    this.mode = "first";
    this.heading = walker.yaw;
    this.fpPitch = walker.pitch;
    this.own = { name: "", x: 0, y: 0, z: 0, heading: walker.yaw, visible: 0 };
    if (mode === "third") this.setMode("third", true);
  }

  /** Switch views; the camera eases there unless `instant`. */
  setMode(mode: ViewMode, instant = false): void {
    if (mode === this.mode) return;
    const w = this.walker;
    this.fromPos.copy(this.camera.position);
    this.fromQuat.copy(this.camera.quaternion);
    this.blend = instant ? 1 : 0;
    if (mode === "third") {
      this.fpPitch = w.pitch;
      w.pitchMin = PITCH_MIN;
      w.pitchMax = PITCH_MAX;
      w.pitch = clampPitch(this.tpPitch);
      this.heading = w.yaw;
      this.distance = this.frameDistance();
      this.pivotY = w.feet.y + this.pivotAbove();
    } else {
      this.tpPitch = w.pitch;
      w.pitchMin = -Math.PI / 2 + 0.01;
      w.pitchMax = Math.PI / 2 - 0.01;
      w.pitch = this.fpPitch;
    }
    this.mode = mode;
    if (instant) this.own.visible = mode === "third" ? 1 : 0;
  }

  /** Frame a person `stature` metres tall, whose body rides `swimLift` higher when swimming (the people look's own measures). */
  fit(stature: number, swimLift: number): void {
    if (Number.isFinite(stature) && stature > 0.3) this.stature = stature;
    if (Number.isFinite(swimLift)) this.swimLift = swimLift;
  }

  /** Where the camera orbits above the feet, swimming or not. */
  private pivotAbove(): number {
    return this.stature * PIVOT_SHARE + this.swimLift * this.swim;
  }

  /** A drag has just turned the view: hold the camera where it is put for a moment. */
  noteLook(): void {
    this.sinceDrag = 0;
  }

  /** The distance that frames a person at this camera's field of view. */
  frameDistance(): number {
    return frameDistance(this.camera.fov, this.camera.aspect, this.stature);
  }

  /** Advance by `dt` seconds and place the camera. Call after walker.update(dt). */
  update(dt: number): void {
    const w = this.walker;
    const feet = w.feet;
    if (w.inCave) {
      this.own.visible = 0;
      this.heading = w.yaw;
      this.pivotY = feet.y + this.pivotAbove();
      this.lastFeet.copy(feet);
      this.distance = 0;
      return;
    }
    this.sinceDrag += dt;
    if (!this.started) {
      this.started = true;
      this.lastFeet.copy(feet);
      this.pivotY = feet.y + this.pivotAbove();
    }
    const dx = feet.x - this.lastFeet.x;
    const dz = feet.z - this.lastFeet.z;
    const step = Math.hypot(dx, dz);
    this.lastFeet.copy(feet);
    const teleported = step > TELEPORT_METRES;
    this.swim = ease(this.swim, w.swimming ? 1 : 0, dt, 4);

    if (w.piloting || this.mode === "first") {
      this.heading = w.yaw;
    } else if (teleported) {
      // Set down somewhere new, facing the way the walker was turned.
      this.heading = w.yaw;
      this.pivotY = feet.y + this.pivotAbove();
    } else if (dt > 0 && step / dt > WALKING_SPEED) {
      const walk = headingOf(dx, dz);
      this.heading = wrapAngle(easeAngle(this.heading, walk, dt, TURN_RATE));
      // Walking away from the camera, it swings back in behind, unless you are dragging.
      if (this.sinceDrag > DRAG_HOLD_SECONDS) w.yaw = easeAngle(w.yaw, walk, dt, FOLLOW_RATE * followWeight(w.yaw, walk));
    }

    const own = this.own;
    own.x = feet.x;
    own.y = feet.y;
    own.z = feet.z;
    own.heading = this.heading;

    if (this.mode === "third") {
      this.pivotY = teleported ? this.pivotY : ease(this.pivotY, feet.y + this.pivotAbove(), dt, 14);
      // Over water, keep above the highest wave at the feet or under the camera, easing down as it passes.
      // (walker.update has just put the camera at the eye, so use where this view last put it.)
      const cam = this.toPos;
      const top = Math.max(0, this.sea(feet.x, feet.z), this.sea(cam.x, cam.z));
      this.seaTop = top > this.seaTop || teleported ? top : ease(this.seaTop, top, dt, 1.5);
      const want = this.frameDistance();
      // Hemmed in by a slope behind: rise over it a little before coming in close.
      let rise = 0;
      let best = this.allowedDistance(want, w.pitch);
      for (let r = -RISE_STEP; best < 0.7 * want && w.pitch + r >= PITCH_MIN - 1e-6 && r >= -RISE_MAX; r -= RISE_STEP) {
        const d = this.allowedDistance(want, w.pitch + r);
        if (d > best + 0.05) {
          best = d;
          rise = r;
        }
      }
      this.rise = teleported ? rise : ease(this.rise, rise, dt, RISE_RATE);
      const pitch = this.pitch();
      const allowed = this.allowedDistance(want, pitch);
      this.distance = teleported ? allowed : Math.min(want, ease(this.distance, allowed, dt, allowed < this.distance ? IN_RATE : OUT_RATE));
      // Never deeper into the hill than a hard stop just short of it.
      this.distance = Math.min(this.distance, this.allowedDistance(want, pitch, 0.06));
    }
    const near = this.mode === "third" ? Math.min(1, Math.max(0, (this.distance - FADE_NEAR) / (FADE_FAR - FADE_NEAR))) : 0;
    own.visible = ease(own.visible, near, dt, 9);
    if (own.visible < 0.01 && near === 0) own.visible = 0;

    this.blend = Math.min(1, this.blend + dt / SWITCH_SECONDS);
    // walker.update has just put the camera at the eye.
    if (this.mode === "first") this.eye.copy(this.camera.position);
    this.place();
  }

  /** Put the camera where the view says, now (also after a drag between frames, so a tap picks along the right ray). */
  place(): void {
    if (this.walker.inCave) return;
    if (this.mode === "first" && this.blend >= 1) return; // the walker has put the eye in place
    if (this.mode === "third") this.orbitPose(this.toPos, this.toQuat);
    else {
      // The walker's own eye, as it placed it.
      this.toPos.copy(this.eye);
      this.toQuat.setFromEuler(this.euler.set(this.walker.pitch, this.walker.yaw, 0));
    }
    if (this.blend >= 1) {
      this.camera.position.copy(this.toPos);
      this.camera.quaternion.copy(this.toQuat);
    } else {
      const b = this.blend;
      const e = b * b * (3 - 2 * b);
      this.camera.position.lerpVectors(this.fromPos, this.toPos, e);
      this.camera.quaternion.slerpQuaternions(this.fromQuat, this.toQuat, e);
    }
    this.camera.updateMatrixWorld();
  }

  /** The orbit's pitch now: the drag's, raised over a slope behind. */
  private pitch(): number {
    return Math.max(PITCH_MIN, this.walker.pitch + this.rise);
  }

  /** How far back the camera may stand at `pitch`, before easing. */
  private allowedDistance(want: number, pitchIn: number, clearance?: number): number {
    const w = this.walker;
    const pitch = pitchOverFloor(pitchIn, this.pivotY, want, this.seaTop + SEA_CLEARANCE);
    const b = backDirection(w.yaw, pitch, this.back);
    return clearDistance(w.feet.x, this.pivotY, w.feet.z, b.x, b.y, b.z, want, this.ground, clearance);
  }

  private orbitPose(pos: Vector3, quat: Quaternion): void {
    const w = this.walker;
    const d = this.distance;
    const pitch = pitchOverFloor(this.pitch(), this.pivotY, d, this.seaTop + SEA_CLEARANCE);
    const b = backDirection(w.yaw, pitch, this.back);
    pos.set(w.feet.x + b.x * d, this.pivotY + b.y * d, w.feet.z + b.z * d);
    // Look at a point a little below the head, so the head stands in the upper middle with the land ahead over it.
    this.aim.set(w.feet.x, this.pivotY - AIM_BELOW_SHARE * this.stature * Math.min(1, d / 2.5), w.feet.z);
    this.look.subVectors(this.aim, pos);
    if (this.look.lengthSq() < 1e-6) return;
    // A camera looks down its -z: build the rotation from yaw and pitch toward the aim.
    const yaw = Math.atan2(-this.look.x, -this.look.z);
    const tilt = Math.atan2(this.look.y, Math.hypot(this.look.x, this.look.z));
    quat.setFromAxisAngle(this.up, yaw);
    const q2 = scratchQuat.setFromAxisAngle(xAxis, tilt);
    quat.multiply(q2);
  }
}

const scratchQuat = new Quaternion();
const xAxis = new Vector3(1, 0, 0);
