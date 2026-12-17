import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { advance, aircraft, distance, still } from "../src/hooks/flight";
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
test("flight commands cannot board, move, dock or exit before flight becomes law",async()=>{
  expect(LAW.natural.movement.flying).toBe(false);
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
  const move={...start,reality:"main" as const};
  await user.mutation(api.presence.move,move);
  for (const command of ["board","fly","land","exit"] as const) {
    await expect(control({...board,command})).rejects.toThrow(/FLIGHT_NOT_ENACTED/);
  }
  expect((await t.query(api.presence.here,{reality:"main"}))[0]).toMatchObject({position:home,heading:0});
  expect((await t.query(api.presence.here,{reality:"main"}))[0]).not.toHaveProperty("aircraft");
  vi.advanceTimersByTime(1000);
  await user.mutation(api.presence.move,{...move,position:{...home,x:home.x+1}});
  await user.mutation(api.presence.leave,{});
  expect(await t.query(api.presence.here,{reality:"main"})).toEqual([]);
  expect((await t.run(ctx=>ctx.db.get("objects",id)))?.position).toEqual(home);
  expect(await count()).toBe(before);
});
