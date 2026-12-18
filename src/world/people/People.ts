/**
 * Everyone else, drawn in the world. The seam:
 *
 *   const people = createPeople(scene, { groundHeight, serverNowMs });
 *   watchPresence((rows) => people.set(rows));   // on every change
 *   people.setSelf(me?.id ?? null);               // never draw your own row
 *   people.update(dt, camera, viewHeightPx, daylight);  // every frame, before render
 *   people.dispose();
 *
 * Each person is a figure (figure.ts) in their own colour (palette.ts), a
 * soft contact shadow, and their name above their head (labels.ts). They are
 * drawn a little in the past and glide between the server's samples
 * (track.ts); they fade in when they arrive, fade out when the server stops
 * listing them or when their row passes the law's 30 s timeout, and blink
 * across a jump to a new place. They walk with a gentle bob and a stride
 * that follows their speed, turn to face their heading, and in deep water
 * float with head and shoulders above the surface.
 *
 * Cost: every figure shares four instanced meshes (body, legs, arms, contact
 * shadows) plus one instanced sprite for the names: five draw calls however
 * many people there are. The frame loop allocates nothing: poses, matrices
 * and buffers are written in place. Figures cast no shadow into the sun's
 * shadow map (it is redrawn only when the sun moves; a moving figure would
 * leave stale shadows), but they receive its shadows, so they darken under
 * the monkeypod's shade.
 */
import {
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type PerspectiveCamera,
  type Scene,
} from "three";
import { float, instancedDynamicBufferAttribute, smoothstep, uv, vec3 } from "three/tsl";
import { InstancedBufferAttribute, MeshBasicNodeMaterial } from "three/webgpu";

import { skyLitMaterial } from "@/world/objects/plaque";
import { LOOKS, isClassicLook, type FigureLook, type LookName } from "./figure";
import { hereNow } from "./hereNow";
import type { CaptionLayout } from "../captionLayout";
import { NameLabels } from "./labels";
import type { OwnBody } from "./own";
import { colorFor } from "./palette";
import { APPEAR_SECONDS, LEAVE_SECONDS, PRESENCE_TIMEOUT_MS } from "./rates";
import { PuppetDrawer, type PuppetState } from "./puppet";
import { isletLook } from "./islet";
import { localLook } from "./local";
import { ramblerLook } from "./rambler";
import { sproutLook } from "./sprout";
import { NAME_GAP, headTops, statureOf } from "./tops";
import { Track, type Pose } from "./track";

/** One row of `presence.here`, as the server sends it. */
export interface PersonRow {
  rider?: { id: string; revision: string; feet: PersonRow["position"] };
  aircraft?: string;
  citizen: string;
  name: string;
  /** Visitors' appearance is dressed from the visit's random id, not the small public name pool. */
  appearance?: string;
  visitor?: boolean;
  position: { x: number; y: number; z: number };
  heading: number;
  at: number;
}

export interface PeopleOptions {
  /** The shared pass that keeps the world's captions apart (src/world/captionLayout.ts); names take part. */
  captions?: CaptionLayout;
  /** Ground height under (x, z), metres above the sea. */
  groundHeight: (x: number, z: number) => number;
  supported?: (x: number, y: number, z: number) => boolean;
  ride?: (id: string, revision: string, pose: Pose) => boolean;
  /** The sea's surface at (x, z) now, metres (Water.surfaceHeight), so swimmers ride the swell. Calm sea at 0 if not set. */
  waterHeight?: (x: number, z: number) => number;
  /** The server's clock now, ms (synced; see src/net/clock.ts). */
  serverNowMs: () => number;
  /** Which figure to draw (DEFAULT_LOOK if not set). */
  look?: LookName;
  /** Layer for the names and contact shadows: one the sea's reflection does not draw. */
  detailLayer?: number;
}

export interface People {
  set(rows: readonly PersonRow[]): void;
  setSelf(id: string | null): void;
  /** Your own figure, drawn from this record each frame (own.ts); null draws none. */
  setOwn(own: OwnBody | null): void;
  update(dt: number, camera: PerspectiveCamera, viewHeightPx: number, daylight: number, onlySelf?: boolean): void;
  /** How many others are being drawn now (arriving and leaving included). */
  readonly drawn: number;
  /** The look's typical stature (metres, feet to crown) and how far a swimmer's body is lifted: what the view from behind frames. */
  readonly figure: { stature: number; swimLift: number };
  /** Bench only: everyone drawn with a painted look, with their probe points (puppet.ts probePoints). */
  probes(): PersonProbe[];
  /**
   * Where a citizen's figure is drawn now (feet, facing), written into `out`,
   * and how visible it is, 0 to 1. 0 when no figure for them is drawn here.
   * Your own citizen id finds your own figure.
   */
  poseOf(citizen: string, out: { x: number; y: number; z: number; heading: number }): number;
  /** Everyone else drawn last frame, with where their feet and the top of their head were: for captions and picking. */
  heads(): readonly PersonHead[];
  /** Leave these citizens' names off the scene while a caption says them instead. */
  hideNames(citizens: readonly string[]): void;
  dispose(): void;
}

/** One person drawn last frame: feet at (x, feet, z), the top of the head at `top`, and how visible. */
export interface PersonHead {
  citizen: string;
  name: string;
  visitor?: boolean;
  x: number;
  z: number;
  feet: number;
  top: number;
  visible: number;
}

export interface PersonProbe {
  name: string;
  x: number;
  z: number;
  probe: PuppetState["probe"];
}

/** A missing row is held this long before fading, in case it comes straight back (a fresh start after a jump). */
const GONE_GRACE_SECONDS = 0.35;
/** Feet this far under the sea are swimming (the walker floats them at -1.51 m). */
const SWIM_FEET_Y = -1.35;
/** The figure everyone is drawn as, unless the bench asks for another with ?look=. */
export const DEFAULT_LOOK: LookName = "local";
/** How quickly a swimmer follows the sea's surface, seconds: they bob with the swell without jitter. */
const SEA_FOLLOW_SECONDS = 0.08;
/** How far a swimmer is lifted, so head and shoulders ride above the surface. */
const SWIM_LIFT = 0.3;
/** Metres covered in one full stride cycle (two steps), walking. */
const STRIDE = 1.35;
const CONTACT_SHADOW_SIZE = 0.8;
const CONTACT_SHADOW_STRENGTH = 0.38;

interface Person {
  aboard?: PersonRow;
  id: string;
  name: string;
  visitor?: boolean;
  color: Color;
  track: Track;
  pose: Pose;
  /** Arrival/leaving fade, 0 to 1. */
  fade: number;
  here: boolean;
  goneFor: number;
  lastX: number;
  lastZ: number;
  started: boolean;
  speed: number;
  phase: number;
  gait: number;
  swim: number;
  /** The sea's surface under a swimmer, smoothed (NaN until first sampled). */
  sea: number;
  /** A painted look's own moving state (puppet.ts). */
  puppet: PuppetState | null;
  /** Where it was drawn last frame, for `heads`. */
  head?: PersonHead;
}

/** One instanced part (body, legs, arms or contact shadows) with a per-instance fade. */
class Part {
  readonly mesh: InstancedMesh;
  readonly fade: InstancedBufferAttribute;
  constructor(geometry: BufferGeometry, capacity: number, material: (fade: InstancedBufferAttribute) => Material, colored: boolean) {
    this.fade = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.fade.setUsage(DynamicDrawUsage);
    this.mesh = new InstancedMesh(geometry, material(this.fade), capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    if (colored) {
      this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      this.mesh.instanceColor.setUsage(DynamicDrawUsage);
    }
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  /** Upload the first `count` instances. */
  commit(count: number): void {
    this.mesh.count = count;
    if (count === 0) return;
    upload(this.mesh.instanceMatrix, count);
    if (this.mesh.instanceColor) upload(this.mesh.instanceColor, count);
    upload(this.fade, count);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    (this.mesh.material as Material).dispose();
  }
}

function upload(a: InstancedBufferAttribute, count: number): void {
  a.clearUpdateRanges();
  a.addUpdateRange(0, count * a.itemSize);
  a.needsUpdate = true;
}

/** A figure's material: lit by the world's sun and sky, faded by dithering so figures need no sorting. */
function figureMaterial(fade: InstancedBufferAttribute): Material {
  const m = skyLitMaterial("Person");
  m.vertexColors = true;
  m.roughnessNode = float(0.72);
  m.metalnessNode = float(0);
  m.alphaHash = true;
  m.opacityNode = instancedDynamicBufferAttribute(fade);
  return m;
}

/** A soft round darkening on the ground under the feet. */
function contactShadowMaterial(fade: InstancedBufferAttribute): Material {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const r = uv().sub(0.5).length().mul(2);
  const soft = smoothstep(1, 0.15, r);
  m.colorNode = vec3(0.02, 0.025, 0.03);
  m.opacityNode = soft.mul(soft).mul(instancedDynamicBufferAttribute(fade)).mul(CONTACT_SHADOW_STRENGTH);
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.polygonOffsetUnits = -2;
  m.fog = false;
  return m;
}

export function createPeople(scene: Scene, options: PeopleOptions): People {
  const lookName: LookName = options.look ?? DEFAULT_LOOK;
  const look: FigureLook | null = isClassicLook(lookName) ? LOOKS[lookName]() : null;
  const puppets = look ? null : new PuppetDrawer(scene, lookName === "sprout" ? sproutLook() : lookName === "islet" ? isletLook() : lookName === "local" ? localLook() : ramblerLook());
  const stride = puppets ? puppets.stride : STRIDE;
  const swimLift = puppets ? puppets.swimLift : SWIM_LIFT;
  const swimReach = puppets ? puppets.swimReach : 0;
  const nameHeight = puppets ? puppets.nameHeight : look!.nameHeight;
  // A painted look's names float just over each person's own hair or hat (tops.ts).
  const topOf = puppets ? headTops(puppets.look) : null;
  const figure = { stature: puppets ? statureOf(puppets.look) : nameHeight - NAME_GAP, swimLift };
  const detailLayer = options.detailLayer ?? 1;
  const people = new Map<string, Person>();
  const list: Person[] = [];
  let selfId: string | null = null;
  let hiddenNames: readonly string[] = [];
  const heads: PersonHead[] = [];
  const seated = new Set<string>();
  let own: OwnBody | null = null;
  /** Your own figure's moving state, in `list` while it shows. */
  let ownP: Person | null = null;
  let selfAt = -Infinity;
  let countClock = 0;
  let capacity = 0;
  let disposed = false;

  let body!: Part;
  let legs: Part | null = null;
  let arms: Part | null = null;
  let shadows!: Part;
  const shadowGeometry = new PlaneGeometry(CONTACT_SHADOW_SIZE, CONTACT_SHADOW_SIZE).rotateX(-Math.PI / 2);
  const labels = new NameLabels(scene, detailLayer, options.captions);
  const parts = () => [body, legs, arms, shadows];

  const build = (cap: number) => {
    for (const p of parts()) p?.dispose();
    capacity = cap;
    const figure = (geometry: BufferGeometry, n: number) => {
      const part = new Part(geometry, n, figureMaterial, true);
      part.mesh.receiveShadow = true;
      part.mesh.castShadow = false;
      scene.add(part.mesh);
      return part;
    };
    if (look) {
      body = figure(look.body, cap);
      legs = look.leg ? figure(look.leg, cap * 2) : null;
      arms = look.arm ? figure(look.arm, cap * 2) : null;
    }
    puppets?.ensure(cap);
    shadows = new Part(shadowGeometry, cap, contactShadowMaterial, false);
    shadows.mesh.layers.set(detailLayer);
    shadows.mesh.renderOrder = 1;
    scene.add(shadows.mesh);
  };
  build(32);

  // Frame scratch.
  const m4 = new Matrix4();
  const limb = new Matrix4();
  const pivot = new Matrix4();
  const swing = new Matrix4();
  const splay = new Matrix4();
  const q = new Quaternion();
  const pos = new Vector3();
  const one = new Vector3(1, 1, 1);
  const up = new Vector3(0, 1, 0);
  const normal = new Vector3();
  const spreadScale = new Vector3();

  const countHere = (now: number) => {
    let others = 0;
    for (const p of list) if (p.here && p.track.lastAt >= now - PRESENCE_TIMEOUT_MS) others++;
    const self = selfAt >= now - PRESENCE_TIMEOUT_MS ? 1 : 0;
    hereNow.set(others + self, others);
  };

  const set: People["set"] = (rows) => {
    if (disposed) return;
    const now = options.serverNowMs();
    for (const p of list) p.goneFor = p.here ? -1 : p.goneFor; // -1: not seen in this list yet
    selfAt = -Infinity;
    seated.clear();
    for (const r of rows) {
      if (r.aircraft) seated.add(r.citizen);
      if (r.citizen === selfId) {
        selfAt = r.at;
        continue;
      }
      if (r.at < now - PRESENCE_TIMEOUT_MS) continue;
      let p = people.get(r.citizen);
      if (!p) {
        p = {
          id: r.citizen,
          name: r.name,
          visitor: r.visitor,
          color: new Color(colorFor(r.appearance ?? r.name)),
          track: new Track(),
          pose: { x: r.position.x, y: r.position.y, z: r.position.z, heading: r.heading, blink: 1 },
          fade: 0,
          here: true,
          goneFor: 0,
          lastX: r.position.x,
          lastZ: r.position.z,
          started: false,
          speed: 0,
          phase: 0,
          gait: 0,
          swim: 0,
          sea: Number.NaN,
          puppet: puppets ? puppets.state(r.appearance ?? r.name) : null,
        };
        people.set(r.citizen, p);
        list.push(p);
      }
      if (!p.here && p.fade <= 0.01) p.track.clear();
      p.here = true;
      p.goneFor = 0;
      if (p.name !== r.name) {
        p.name = r.name;
        if (puppets) p.puppet = puppets.state(r.appearance ?? r.name);
      }
      if (p.aboard?.rider?.id !== r.rider?.id || p.aboard?.rider?.revision !== r.rider?.revision) {
        p.track.clear();
        p.started = false;
      }
      p.aboard = r.rider ? r : undefined;
      const spot = r.rider?.feet ?? r.position;
      p.track.push(r.at, spot.x, spot.y, spot.z, r.heading);
    }
    for (const p of list) if (p.goneFor === -1) {
      p.here = false;
      p.goneFor = 0;
    }
    countHere(now);
  };

  /** Both legs (or both arms) of person `p`, instance n: pivot at the hip or shoulder, then swing. */
  const poseLimbs = (look: FigureLook, part: Part, n: number, p: Person, at: readonly number[], arm: boolean, amount: number, s: number, running: number, now: number) => {
    for (let lr = 0; lr < 2; lr++) {
      const sign = lr === 0 ? 1 : -1;
      // Legs and arms swing in opposition: the right leg goes forward with the left arm.
      let angle = amount * p.gait * (1 + 0.4 * running) * s * (arm ? -sign : sign) * (1 - p.swim);
      // Swimming: arms reach forward and sweep, legs kick gently.
      angle += arm ? p.swim * (0.55 + 0.25 * Math.sin(now * 0.0025 + lr)) : p.swim * 0.18 * Math.sin(now * 0.004 + lr * Math.PI);
      pivot.makeTranslation(at[0]! * sign, at[1]!, at[2]!);
      splay.makeRotationZ(arm ? look.armSplay * sign : 0);
      swing.makeRotationX(angle);
      limb.multiplyMatrices(m4, pivot).multiply(splay).multiply(swing);
      const i = n * 2 + lr;
      part.mesh.setMatrixAt(i, limb);
      part.mesh.setColorAt(i, p.color);
      (part.fade.array as Float32Array)[i] = p.fade * p.pose.blink;
    }
  };

  const update: People["update"] = (dt, camera, viewHeightPx, daylight, onlySelf = false) => {
    if (disposed) return;
    const now = options.serverNowMs();
    countClock += dt;
    if (countClock > 1) {
      countClock = 0;
      countHere(now);
    }
    const ground = options.groundHeight;
    const ownIndex = ownP ? list.indexOf(ownP) : -1;
    if (own && own.visible > 0.001) {
      if (!ownP) ownP = { id: "", name: "", color: new Color(), track: new Track(), pose: { x: own.x, y: own.y, z: own.z, heading: own.heading, blink: 1 }, fade: 0, here: false, goneFor: 0, lastX: own.x, lastZ: own.z, started: false, speed: 0, phase: 0, gait: 0, swim: 0, sea: Number.NaN, puppet: null };
      if (ownP.name !== own.name || (puppets && !ownP.puppet)) {
        ownP.name = own.name;
        ownP.color.set(colorFor(own.name));
        ownP.puppet = puppets ? puppets.state(own.name) : null;
      }
      if (ownIndex < 0) list.push(ownP);
    } else if (ownIndex >= 0) {
      list.splice(ownIndex, 1);
      ownP!.started = false;
    }
    if (list.length > capacity) build(Math.max(capacity * 2, list.length));
    let n = 0;
    puppets?.begin();
    labels.begin();
    labels.setDaylight(daylight);
    heads.length = 0;
    for (let k = list.length - 1; k >= 0; k--) {
      const p = list[k]!;
      const mine = p === ownP;
      if (onlySelf && !mine) continue;
      if (mine) {
        p.fade = own!.visible;
      } else {
        // Silent past the law's timeout: no longer present.
        if (p.here && p.track.lastAt < now - PRESENCE_TIMEOUT_MS) p.here = false;
        if (!p.here) p.goneFor += dt;
        const leaving = !p.here && p.goneFor > GONE_GRACE_SECONDS;
        p.fade = leaving ? Math.max(0, p.fade - dt / LEAVE_SECONDS) : Math.min(1, p.fade + dt / APPEAR_SECONDS);
        if (leaving && p.fade <= 0) {
          people.delete(p.id);
          list.splice(k, 1);
          continue;
        }
        if (p.track.size === 0) continue;
      }
      const pose = mine ? ownPose(p.pose) : p.track.sample(now - p.track.delayMs(), p.pose);

      // Speed from how far the drawn figure moved, ignoring a jump's snap.
      const step = Math.hypot(pose.x - p.lastX, pose.z - p.lastZ);
      const inst = !p.started || step > 2 || dt <= 0 ? 0 : step / dt;
      p.started = true;
      p.lastX = pose.x;
      p.lastZ = pose.z;
      const rider = p.aboard?.rider;
      if (rider && !options.ride?.(rider.id, rider.revision, pose)) Object.assign(pose, p.aboard!.position);
      p.speed += (inst - p.speed) * Math.min(1, dt * 6);
      const swimming = pose.y < SWIM_FEET_Y;
      p.swim += ((swimming ? 1 : 0) - p.swim) * Math.min(1, dt * 3);
      const walking = Math.min(1, Math.max(0, (p.speed - 0.15) / 0.9));
      p.gait += (walking - p.gait) * Math.min(1, dt * 5);
      const running = Math.min(1, Math.max(0, (p.speed - 2.4) / 2));
      p.phase = (p.phase + ((p.speed * dt) / (stride * (1 + 0.5 * running))) * Math.PI * 2) % (Math.PI * 200);

      // Feet: the reported height, settled onto this browser's ground when walking on it.
      const g = options.supported?.(pose.x, pose.y, pose.z) ? pose.y : ground(pose.x, pose.z);
      let y = pose.y;
      if (!swimming && Math.abs(y - g) < 0.35) y = g;
      // A swimmer floats on the swell: the walker holds them under a calm sea, so add the surface's height here.
      if (options.waterHeight && p.swim > 0) {
        // Read the sea under the shoulders, which ride ahead of the feet as the swimmer leans into the stroke.
        const sea = options.waterHeight(pose.x - Math.sin(pose.heading) * swimReach, pose.z - Math.cos(pose.heading) * swimReach);
        p.sea = Number.isNaN(p.sea) ? sea : p.sea + (sea - p.sea) * Math.min(1, dt / SEA_FOLLOW_SECONDS);
        y += p.sea * p.swim;
      } else p.sea = Number.NaN;
      // The sea under them, for fading what is below it: a swimmer's smoothed one, or the surface where a wader stands.
      const seaHere = !Number.isNaN(p.sea) ? p.sea : options.waterHeight && g < 0.3 ? options.waterHeight(pose.x, pose.z) : 0;
      const air = Math.max(0, y - g);
      const s = Math.sin(p.phase);
      const visible = p.fade * pose.blink;
      const far = Math.hypot(pose.x - camera.position.x, pose.z - camera.position.z);

      if (look) {
        // Body: stand at the feet, face the heading, lean a little into a run.
        const bob = look.bob * p.gait * (1 - p.swim) * (Math.cos(2 * p.phase) * (1 + running)) + p.swim * 0.035 * Math.sin(now * 0.0021 + p.phase);
        q.setFromAxisAngle(up, pose.heading);
        pos.set(pose.x, y + bob + SWIM_LIFT * p.swim, pose.z);
        m4.compose(pos, q, one);
        if (running > 0) m4.multiply(swing.makeRotationX(-0.1 * running * p.gait));
        body.mesh.setMatrixAt(n, m4);
        body.mesh.setColorAt(n, p.color);
        (body.fade.array as Float32Array)[n] = visible;

        if (legs) poseLimbs(look, legs, n, p, look.hip, false, look.legSwing, s, running, now);
        if (arms) poseLimbs(look, arms, n, p, look.shoulder, true, look.armSwing, s, running, now);
      } else if (puppets && p.puppet) {
        const sitting = mine ? own?.seated : seated.has(p.id);
        const portraitPose = onlySelf ? own?.portraitPose : undefined;
        puppets.draw(p.puppet, { portraitPose, seated:sitting, x: pose.x, y, z: pose.z, heading: pose.heading, air:sitting?0:air, phase: p.phase, gait: sitting?0:p.gait, running:sitting?0:running, swim: p.swim, visible, far, dt, now, sea: seaHere });
      }

      // Contact shadow on dry ground, fainter and wider as they leave it.
      const dry = g > -0.03 && p.swim < 0.5;
      const lift = Math.min(1, air / 0.8);
      normal.set(ground(pose.x - 0.3, pose.z) - ground(pose.x + 0.3, pose.z), 0.6, ground(pose.x, pose.z - 0.3) - ground(pose.x, pose.z + 0.3)).normalize();
      q.setFromUnitVectors(up, normal);
      pos.set(pose.x, g + 0.025, pose.z);
      const spread = 1 + lift * 0.5;
      m4.compose(pos, q, spreadScale.set(spread, 1, spread));
      shadows.mesh.setMatrixAt(n, m4);
      (shadows.fade.array as Float32Array)[n] = dry ? visible * (1 - 0.7 * lift) : 0;

      // The name sits a little higher the farther it is, so it clears the head as it grows.
      if (!mine) {
        const above = topOf && p.puppet ? topOf(p.puppet.outfit) + NAME_GAP : nameHeight;
        labels.add(p.name, pose.x, y + above + Math.min(0.35, far * 0.007) + swimLift * p.swim, pose.z, hiddenNames.includes(p.id) ? 0 : visible);
        const h = (p.head ??= { citizen: p.id, name: p.name, visitor: p.visitor, x: 0, z: 0, feet: 0, top: 0, visible: 0 });
        h.name = p.name;
        h.x = pose.x;
        h.z = pose.z;
        h.feet = y;
        h.top = y + above - NAME_GAP + swimLift * p.swim;
        h.visible = visible;
        heads.push(h);
      }
      n++;
    }
    if (look) {
      body.commit(n);
      legs?.commit(n * 2);
      arms?.commit(n * 2);
    }
    puppets?.end();
    shadows.commit(n);
    drawn = n;
    labels.end(camera, viewHeightPx, dt);
  };

  /** Your own figure stands exactly where you are, now. */
  const ownPose = (pose: Pose): Pose => {
    pose.x = own!.x;
    pose.y = own!.y;
    pose.z = own!.z;
    pose.heading = own!.heading;
    pose.blink = 1;
    return pose;
  };

  let drawn = 0;
  return {
    set,
    setSelf(id) {
      selfId = id;
      const i = id ? list.findIndex((p) => p.id === id) : -1;
      if (i >= 0) {
        people.delete(list[i]!.id);
        list.splice(i, 1);
      }
    },
    setOwn(body) {
      own = body;
    },
    update,
    get drawn() {
      return drawn - (ownP && list.includes(ownP) ? 1 : 0);
    },
    figure,
    poseOf(citizen, out) {
      const p = citizen === selfId && ownP && list.includes(ownP) ? ownP : people.get(citizen);
      if (!p || p.fade <= 0) return 0;
      const g = options.supported?.(p.pose.x, p.pose.y, p.pose.z) ? p.pose.y : options.groundHeight(p.pose.x, p.pose.z);
      out.x = p.pose.x;
      out.y = Math.abs(p.pose.y - g) < 0.35 ? g : p.pose.y;
      out.z = p.pose.z;
      out.heading = p.pose.heading;
      return p.fade * p.pose.blink;
    },
    heads: () => heads,
    hideNames(citizens) {
      hiddenNames = citizens;
    },
    probes() {
      const out: PersonProbe[] = [];
      for (const p of list) if (p.puppet) out.push({ name: p.name, x: p.pose.x, z: p.pose.z, probe: p.puppet.probe });
      return out;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const p of parts()) p?.dispose();
      look?.body.dispose();
      look?.leg?.dispose();
      look?.arm?.dispose();
      puppets?.dispose();
      shadowGeometry.dispose();
      labels.dispose();
      hereNow.reset();
    },
  };
}
