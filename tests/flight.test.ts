import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { requireVacantAircraft } from "../convex/flightSafety";
import { LAW } from "../convex/law";
import { advance, aircraft, distance, exitPoint, still } from "../src/hooks/flight";
import { groundHeight } from "../src/hooks/terrain";
import { world, sessionIdentity } from "./setup";

const home = {x:39,y:groundHeight(39,14),z:14};
const start = {position:home,heading:0};
afterEach(()=>vi.useRealTimers());

test("normalizes diagonal travel, bounds elapsed time and hovers",()=>{
  const up = advance(start,home,{...still,lift:1},10,false);
  if (!("position" in up)) throw Error("no pose");
  expect(up.position.y-home.y).toBeCloseTo(3.2);
  const next=advance(up,home,{forward:10,right:1,lift:1,turn:1},0.2,false);
  expect(distance(next.position,up.position)).toBeCloseTo(1.6);
  expect(next.heading).toBeCloseTo(0.36);
  expect(advance(next,home,still,1,false)).toEqual(next);
  expect(advance(next,home,still,1,true)).toEqual(next);
});
test("keeps flight above sea, out of hills and inside the world's limits",()=>{
  for (const position of [{x:399.95,y:150,z:0},{x:0,y:1,z:250},home]) {
    const pose={position,heading:0};
    const moved=advance(pose,home,{...still,right:1,lift:position.y===150?1:-1},0.4,false);
    expect(moved.position.y).toBe(position.y);
    expect(Math.hypot(moved.position.x,moved.position.z)).toBeLessThanOrEqual(400);
    if(position===home) expect(moved.position).toEqual(home);
  }
});
test("rejects protected, replicated, oversized or private craft",()=>{
  const craft={position:home,name:"Quadcopter: A",visibility:"public",mesh:{min:[-1,0,-1],max:[1,1,1],triangles:12000}};
  expect(aircraft(craft)).toBe(true);
  for(const patch of [{visibility:"private"},{handle:"tree"},{instances:[{}]},{scale:2},{feature:{}},{name:"Boat"},{mesh:{...craft.mesh,triangles:12001}}])
    expect(aircraft({...craft,...patch})).toBe(false);
});
test("chooses dry ground outside rotors, or safe water when no dry exit exists",()=>{
  const berth={x:10,y:1,z:10};
  const dry=exitPoint(berth,(x,z)=>x>12 && z>12 ? 0.6 : -1);
  expect(dry.y).toBe(0.6);
  expect(Math.hypot(dry.x-berth.x,dry.z-berth.z)).toBeGreaterThanOrEqual(2.1-1e-10);
  const edge={x:399,y:1,z:0};
  const water=exitPoint(edge,()=>-5);
  expect(water.y).toBe(0);
  expect(Math.hypot(water.x-edge.x,water.z-edge.z)).toBeGreaterThanOrEqual(2.1-1e-10);
  expect(Math.hypot(water.x,water.z)).toBeLessThanOrEqual(400);
  const land=exitPoint(edge,()=>1);
  expect(land.y).toBe(1);
  expect(Math.hypot(land.x,land.z)).toBeLessThanOrEqual(400);
  expect(()=>exitPoint(berth,()=>NaN)).toThrow(/No safe exit/);
});
test("an active pilot occupies a single aircraft seat, but a stale pilot does not",async()=>{
  const t=world();
  const {code}=await t.mutation(internal.claim.mint,{});
  const result=await t.mutation(api.claim.claim,{code});
  if(result.status!=="complete") throw Error("claim");
  const {id,occupant}=await t.run(async ctx=>{
    const owner=(await ctx.db.query("citizens").first())!;
    const event=(await ctx.db.query("events").first())!;
    const glb=await ctx.storage.store(new Blob(["fixture"]));
    const id=await ctx.db.insert("objects",{reality:"main",kind:"built",data:null,name:"Quadcopter: Kestrel",position:home,
      mesh:{glb,source:glb,language:"js",triangles:100,bytes:1,min:[-1,0,-1],max:[1,1,1],slots:["body"]},
      owner:{kind:"citizen",id:owner._id},visibility:"public",createdBy:event._id,updatedBy:event._id});
    const second=await ctx.db.insert("citizens",{name:"fixture pilot",role:"citizen",foundedAt:Date.now()});
    const occupant=await ctx.db.insert("presence",{reality:"main",citizen:second,position:home,heading:0,at:Date.now(),aircraft:id});
    return {id,occupant};
  });
  const cutoff=Date.now()-LAW.natural.presence.presenceTimeoutSeconds*1000;
  await expect(t.run(ctx=>requireVacantAircraft(ctx.db,id,cutoff))).rejects.toThrow(/already has a pilot/);
  await t.run(ctx=>ctx.db.patch("presence",occupant,{at:cutoff}));
  await expect(t.run(ctx=>requireVacantAircraft(ctx.db,id,cutoff))).resolves.toBeNull();
  await t.run(ctx=>ctx.db.delete("presence",occupant));
  await expect(t.run(ctx=>requireVacantAircraft(ctx.db,id,cutoff))).resolves.toBeNull();
});
test("authenticated flight, docking, presence and disconnect leave the permanent record alone",async()=>{
  expect(LAW.natural.movement.flying).toBe(true);
  vi.useFakeTimers();
  const t=world();
  const {code}=await t.mutation(internal.claim.mint,{});
  const result=await t.mutation(api.claim.claim,{code});
  if(result.status!=="complete") throw Error("claim");
  const user=t.withIdentity(sessionIdentity(result.tokens.accessToken));
  const id=await t.run(async ctx=>{
    const citizen=(await ctx.db.query("citizens").first())!;
    const event=(await ctx.db.query("events").first())!;
    const glb=await ctx.storage.store(new Blob(["fixture"]));
    return ctx.db.insert("objects",{reality:"main",kind:"built",data:null,name:"Quadcopter: Kestrel",position:home,
      mesh:{glb,source:glb,language:"js",triangles:100,bytes:1,min:[-1,0,-1],max:[1,1,1],slots:["body"]},
      owner:{kind:"citizen",id:citizen._id},visibility:"public",createdBy:event._id,updatedBy:event._id});
  });
  const count=()=>t.run(async ctx=>(await ctx.db.query("events").collect()).length);
  const before=await count();
  const board={id,command:"board" as const,stick:still};
  const control=(flight:{id:typeof id; command:"board"|"fly"|"land"|"exit";stick:typeof still})=>user.mutation(api.presence.move,{reality:"main",flight});
  await expect(t.mutation(api.presence.move,{reality:"main",flight:board})).rejects.toThrow();
  const move={...start,reality:"main" as const};
  await user.mutation(api.presence.move,{...move,position:{...home,x:home.x+5}});
  await expect(control(board)).rejects.toThrow(/BAD_POSITION/);
  vi.advanceTimersByTime(1100);
  await user.mutation(api.presence.move,move);
  await control(board);
  await expect(user.mutation(api.presence.move,move)).rejects.toThrow(/BAD_POSITION/);
  vi.advanceTimersByTime(200);
  const up=await control({id,command:"fly",stick:{...still,lift:1}});
  if (!("position" in up)) throw Error("no pose");
  expect(up.position.y-home.y).toBeCloseTo(1.6);
  expect((await t.query(api.presence.here,{reality:"main"}))[0]?.aircraft).toEqual(id);
  await expect(control({...board,command:"exit"})).rejects.toThrow(/BAD_POSITION/);
  vi.advanceTimersByTime(300);
  expect(await control({...board,command:"land"})).toMatchObject(start);
  await control({...board,command:"exit"});
  await control(board);
  await user.mutation(api.presence.leave,{});
  expect(await t.query(api.presence.here,{reality:"main"})).toEqual([]);
  expect((await t.run(ctx=>ctx.db.get("objects",id)))?.position).toEqual(home);
  expect(await count()).toBe(before);
});
