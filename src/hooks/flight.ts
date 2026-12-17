import { groundHeight } from "./terrain";

export type Point = { x: number; y: number; z: number };
export type Pose = { position: Point; heading: number };
export type Stick = { forward: number; right: number; lift: number; turn: number };
export const still: Stick = { forward: 0, right: 0, lift: 0, turn: 0 };
export const speed = 8;
export const seats = 4;

export function aircraft(o: {
  name?: string | null; visibility: string; mesh?: { triangles: number; min: number[]; max: number[] } | null;
  instances?: unknown; scale?: number; rotation?: number[]; feature?: unknown; handle?: unknown;
  position: Point; carved?: boolean; plaque?: unknown;
}) {
  const m = o.mesh, p = o.position;
  return !!(m && o.visibility === "public" && o.name?.startsWith("Quadcopter: ") && o.name.slice(12).trim() &&
    !o.instances && !o.feature && !o.handle && !o.carved && !o.plaque && (o.scale ?? 1) === 1 &&
    !o.rotation?.some(v => v !== 0) && m.triangles <= 12000 &&
    m.min.length === 3 && m.max.length === 3 &&
    m.min.every((v,i) => v >= (i === 1 ? 0 : -2)) && m.max.every((v,i) => v <= (i === 1 ? 1.5 : 2)) &&
    p.y >= 0.5 && Math.abs(p.y - groundHeight(p.x,p.z)) <= 0.35);
}

export const distance = (a: Point,b: Point) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

// The server integrates bounded inputs. Never accept a client-supplied airborne position.
export function advance(from: Pose, home: Point, input: Stick, elapsed: number, landing: boolean): Pose {
  const dt = Math.min(0.4, Math.max(0, elapsed));
  const {position: p} = from;
  const axis = (v: number) => Number.isFinite(v) ? Math.max(-1,Math.min(1,v)) : 0;
  const heading = from.heading + axis(input.turn) * 1.8 * dt;
  if (landing) {
    const d = distance(p,home);
    if (d <= 2) {
      if (d <= speed*dt) return {position: home, heading: 0};
      const share = speed*dt/d;
      return {position: {x:p.x+(home.x-p.x)*share,y:p.y+(home.y-p.y)*share,z:p.z+(home.z-p.z)*share},heading};
    }
    return from;
  }
  const f = axis(input.forward), r = axis(input.right), u = axis(input.lift);
  const step = speed*dt/Math.max(1,Math.hypot(f,r,u));
  const s = Math.sin(heading), c = Math.cos(heading);
  const y = Math.min(150,p.y+step*u);
  const clear = (x:number, z:number) => {
    // A vertical takeoff corridor is the only exception to cruising clearance.
    if (Math.hypot(x-home.x,z-home.z) < 0.01) return y >= home.y;
    return Math.hypot(x,z) <= 400 && y >= Math.max(0,groundHeight(x,z))+1;
  };
  let x=p.x, z=p.z;
  const dx = step*(r*c-f*s), dz = step*(-r*s-f*c);
  const steps = Math.max(1,Math.ceil(Math.hypot(dx,dz)/0.1));
  for (let i=1;i<=steps;i++) {
    const nx=p.x+dx*i/steps, nz=p.z+dz*i/steps;
    if (!clear(nx,nz)) break;
    x=nx; z=nz;
  }
  return {position:{x,y:clear(x,z)?y:p.y,z},heading};
}

export function exitPoint(home: Point, height: (x: number, z: number) => number = groundHeight): Point {
  let dry: Point | undefined, water: Point | undefined, cost = Infinity;
  for (const radius of [2.1,3,4,5,6]) {
    for (let i=0;i<16;i++) {
      const angle=i*Math.PI/8;
      const x=home.x+radius*Math.sin(angle), z=home.z+radius*Math.cos(angle);
      if (Math.hypot(x,z)>400) continue;
      const y=height(x,z);
      if (!Number.isFinite(y)) continue;
      if (y<0) {
        water ??= {x,y:0,z};
      } else {
        const score=Math.abs(y-home.y)+radius*0.1;
        if (score<cost) {
          dry={x,y,z};
          cost=score;
        }
      }
    }
  }
  if (dry) return dry;
  if (water) return water;
  throw new Error("No safe exit outside the rotor and within the world.");
}
