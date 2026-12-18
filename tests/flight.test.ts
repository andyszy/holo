import { afterEach, expect, test, vi } from "vitest";
import { Vector3 } from "three";
import { api, internal } from "../convex/_generated/api";
import { requireVacantAircraft } from "../convex/flightSafety";
import { LAW } from "../convex/law";
import { advance, aircraft, distance, exitPoint, still } from "../src/hooks/flight";
import { groundHeight } from "../src/hooks/terrain";
import { attachFlight } from "../src/world/flight";
import { world, sessionIdentity } from "./setup";

const flightNet = vi.hoisted(() => ({ pilot: vi.fn(), leave: vi.fn(), presence: vi.fn(), me: vi.fn() }));
vi.mock("../src/world/gameplay", () => ({ pilot: flightNet.pilot }));
vi.mock("../src/net/presence", () => ({ leavePresenceConfirmed: flightNet.leave }));
vi.mock("../src/net", () => ({
  watchMe: (cb: (me: {id:string}|null) => void) => { flightNet.me.mockImplementation(cb); cb({id:"pilot"}); return () => {}; },
  watchObjects: (cb: (objects: unknown[]) => void) => { cb([{
    id:"craft", owner:{kind:"citizen",id:"pilot"}, updatedBy:"revision", reality:"main",
    position:home, name:"Quadcopter: Kestrel", visibility:"public",
    mesh:{min:[-1,0,-1],max:[1,1,1],triangles:100},
  }]); return () => {}; },
  watchPresence: (cb: (rows: unknown[]) => void) => {
    flightNet.presence.mockImplementation(cb);
    cb([]);
    return () => {};
  },
  worldTime: () => Date.now()/1000,
}));

const home = {x:39,y:groundHeight(39,14),z:14};
const start = {position:home,heading:0};
afterEach(()=>{ vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetAllMocks(); });

test("hidden flight waits for the last steering write and server leave before walking",async()=>{
  vi.useFakeTimers();
  const docListeners=new Map<string,()=>void>(), winListeners=new Map<string,(e:KeyboardEvent)=>void>();
  const doc={
    hidden:false, body:{appendChild:vi.fn()},
    createElement:()=>({style:{},hidden:true,textContent:"",remove:vi.fn()}),
    addEventListener:(name:string,cb:()=>void)=>docListeners.set(name,cb),
    removeEventListener:(name:string)=>docListeners.delete(name),
  };
  const win={
    addEventListener:(name:string,cb:(e:KeyboardEvent)=>void)=>winListeners.set(name,cb),
    removeEventListener:(name:string)=>winListeners.delete(name),
  };
  vi.stubGlobal("document",doc);
  vi.stubGlobal("window",win);
  let finishFlight!: (pose:typeof start & {at:number})=>void;
  flightNet.pilot.mockResolvedValueOnce({...start,at:Date.now()}).mockImplementationOnce(()=>new Promise(resolve=>{finishFlight=resolve;}));
  flightNet.leave.mockResolvedValue(undefined);
  const walker={feet:new Vector3(home.x,home.y,home.z),grounded:true,piloting:false,
    standAt:vi.fn(),yaw:0};
  const rig={mode:"first",own:{seated:false},setMode:vi.fn()};
  const layer={flight:vi.fn()};
  const flight=attachFlight(walker as never,rig as never,layer as never,{poseOf:vi.fn()} as never);
  winListeners.get("keydown")!({code:"KeyF",target:null,repeat:false} as unknown as KeyboardEvent);
  await Promise.resolve();
  expect(walker.piloting).toBe(true);
  vi.advanceTimersByTime(250);
  flight.update(0.016);
  doc.hidden=true;
  docListeners.get("visibilitychange")!();
  expect(walker.piloting).toBe(true);
  expect(flightNet.leave).not.toHaveBeenCalled();
  finishFlight({...start,at:Date.now()});
  await vi.waitFor(()=>expect(flightNet.leave).toHaveBeenCalledTimes(1));
  await vi.waitFor(()=>expect(walker.piloting).toBe(false));
  const step=exitPoint(home)!;
  expect(walker.standAt).toHaveBeenCalledWith(step.x,step.z,home.x,home.z);
  flight.dispose();
});

test("a stale server pilot is cleared before a local walker can move",async()=>{
  const listeners=new Map<string,()=>void>();
  const doc={
    hidden:false,body:{appendChild:vi.fn()},
    createElement:()=>({style:{},hidden:true,textContent:"",remove:vi.fn()}),
    addEventListener:(name:string,cb:()=>void)=>listeners.set(name,cb),
    removeEventListener:(name:string)=>listeners.delete(name),
  };
  vi.stubGlobal("document",doc);
  vi.stubGlobal("window",{addEventListener:vi.fn(),removeEventListener:vi.fn()});
  let finishLeave!:()=>void;
  flightNet.leave.mockImplementationOnce(()=>new Promise<void>(resolve=>{finishLeave=resolve;}));
  const walker={feet:new Vector3(10,0,10),grounded:true,piloting:false,standAt:vi.fn()};
  const rig={mode:"first",own:{seated:false},setMode:vi.fn()};
  const flight=attachFlight(walker as never,rig as never,{flight:vi.fn()} as never,{poseOf:vi.fn()} as never);
  flightNet.presence([{citizen:"pilot",aircraft:"craft",at:Date.now(),position:home,heading:0}]);
  expect(walker.piloting).toBe(true);
  expect(walker.standAt).not.toHaveBeenCalled();
  await vi.waitFor(()=>expect(flightNet.leave).toHaveBeenCalledTimes(1));
  expect(walker.piloting).toBe(true);
  finishLeave();
  await vi.waitFor(()=>expect(walker.piloting).toBe(false));
  expect(walker.standAt).not.toHaveBeenCalled();
  flight.dispose();
});

function flightClient() {
  vi.useFakeTimers({toFake:["Date"]});
  let now=100;
  vi.spyOn(performance,"now").mockImplementation(()=>now);
  const listeners=new Map<string,(event?: KeyboardEvent)=>void>();
  const doc={
    hidden:false,body:{appendChild:vi.fn()},
    createElement:()=>({style:{},hidden:true,textContent:"",remove:vi.fn()}),
    addEventListener:(name:string,cb:()=>void)=>listeners.set(name,cb),
    removeEventListener:vi.fn(),
  };
  vi.stubGlobal("document",doc);
  vi.stubGlobal("window",{
    addEventListener:(name:string,cb:(event?:KeyboardEvent)=>void)=>listeners.set(name,cb),
    removeEventListener:vi.fn(),
  });
  const walker={feet:new Vector3(home.x,home.y,home.z),grounded:true,piloting:false,standAt:vi.fn(),yaw:0};
  const rig={mode:"first",own:{seated:false},setMode:vi.fn()};
  const layer={flight:vi.fn()};
  const flight=attachFlight(walker as never,rig as never,layer as never,{poseOf:vi.fn()} as never);
  const key=(code:string)=>listeners.get("keydown")!({code,target:null,repeat:false} as KeyboardEvent);
  const advance=(ms:number)=>{
    now+=ms;
    vi.setSystemTime(Date.now()+ms);
    flight.update(0.016);
  };
  return {walker,rig,layer,flight,key,advance,
    pagehide:()=>listeners.get("pagehide")!(),
    changeUser:(id:string)=>flightNet.me({id}),
  };
}

test("missing-token leave holds the pilot until expiry and steps outside the rotors",async()=>{
  const client=flightClient();
  flightNet.pilot.mockResolvedValueOnce({...start,at:Date.now()});
  client.key("KeyF");
  await vi.waitFor(()=>expect(client.walker.piloting).toBe(true));
  flightNet.leave.mockRejectedValue(new Error("Cannot confirm leave without an access token."));
  client.pagehide();
  await vi.waitFor(()=>expect(flightNet.leave).toHaveBeenCalledTimes(1));
  client.advance(29000);
  expect(client.walker.piloting).toBe(true);
  expect(client.walker.standAt).not.toHaveBeenCalled();
  client.advance(1000);
  await vi.waitFor(()=>expect(client.walker.piloting).toBe(false));
  const step=exitPoint(home);
  expect(client.walker.standAt).toHaveBeenCalledWith(step.x,step.z,home.x,home.z);
  client.flight.dispose();
});

test("account change never retries leave using the new account",async()=>{
  const client=flightClient();
  flightNet.pilot.mockResolvedValueOnce({...start,at:Date.now()});
  client.key("KeyF");
  await vi.waitFor(()=>expect(client.walker.piloting).toBe(true));
  let rejectLeave!:(error:Error)=>void;
  flightNet.leave.mockImplementationOnce(()=>new Promise((_,reject)=>{rejectLeave=reject;}));
  client.pagehide();
  client.changeUser("someone-else");
  rejectLeave(new Error("Token expired"));
  await Promise.resolve();
  client.advance(5000);
  expect(flightNet.leave).toHaveBeenCalledTimes(1);
  expect(client.walker.piloting).toBe(true);
  client.advance(25000);
  expect(client.walker.piloting).toBe(false);
  expect(flightNet.leave).toHaveBeenCalledTimes(1);
  client.flight.dispose();
});

test("switching accounts while mounted never sends a leave with the new identity",async()=>{
  const client=flightClient();
  flightNet.pilot.mockResolvedValueOnce({...start,at:Date.now()});
  client.key("KeyF");
  await vi.waitFor(()=>expect(client.walker.piloting).toBe(true));
  client.changeUser("someone-else");
  client.advance(2000);
  expect(flightNet.leave).not.toHaveBeenCalled();
  expect(client.walker.piloting).toBe(true);
  client.advance(28000);
  expect(client.walker.piloting).toBe(false);
  expect(flightNet.leave).not.toHaveBeenCalled();
  client.flight.dispose();
});

test("switching accounts during boarding never sends a leave using the new identity",async()=>{
  const client=flightClient();
  let finishBoard!:(pose:typeof start & {at:number})=>void;
  flightNet.pilot.mockImplementationOnce(()=>new Promise(resolve=>{finishBoard=resolve;}));
  client.key("KeyF");
  client.changeUser("someone-else");
  client.advance(5000);
  expect(flightNet.leave).not.toHaveBeenCalled();
  expect(client.walker.piloting).toBe(true);
  finishBoard({...start,at:Date.now()});
  await Promise.resolve();
  client.advance(29000);
  expect(client.walker.piloting).toBe(true);
  client.advance(1000);
  expect(client.walker.piloting).toBe(false);
  expect(flightNet.leave).not.toHaveBeenCalled();
  const step=exitPoint(home);
  expect(client.walker.standAt).toHaveBeenCalledWith(step.x,step.z,home.x,home.z);
  client.flight.dispose();
});

test("unanswered boarding is bounded by an acknowledged leave, without teleporting on refusal",async()=>{
  const client=flightClient();
  flightNet.pilot.mockImplementationOnce(()=>new Promise(()=>{}));
  flightNet.leave.mockResolvedValue(undefined);
  client.key("KeyF");
  client.pagehide();
  client.advance(4999);
  expect(flightNet.leave).not.toHaveBeenCalled();
  expect(client.walker.piloting).toBe(true);
  client.advance(1);
  await vi.waitFor(()=>expect(flightNet.leave).toHaveBeenCalledTimes(1));
  await vi.waitFor(()=>expect(client.walker.piloting).toBe(false));
  expect(client.walker.standAt).not.toHaveBeenCalled();
  client.flight.dispose();

  const refused=flightClient();
  flightNet.pilot.mockRejectedValueOnce(new Error("BAD_POSITION"));
  refused.key("KeyF");
  await vi.waitFor(()=>expect(refused.walker.piloting).toBe(false));
  expect(refused.walker.standAt).not.toHaveBeenCalled();
  expect(flightNet.leave).toHaveBeenCalledTimes(1);
  refused.flight.dispose();
});

test("a server refusal while mounted does not move the pilot or send a leave",async()=>{
  const client=flightClient();
  flightNet.pilot.mockResolvedValueOnce({...start,at:Date.now()});
  client.key("KeyF");
  await vi.waitFor(()=>expect(client.walker.piloting).toBe(true));
  flightNet.pilot.mockRejectedValueOnce(new Error("BAD_POSITION"));
  client.advance(200);
  await vi.waitFor(()=>expect(flightNet.pilot).toHaveBeenCalledTimes(2));
  expect(client.walker.standAt).not.toHaveBeenCalled();
  expect(client.walker.piloting).toBe(true);
  expect(flightNet.leave).not.toHaveBeenCalled();
  client.flight.dispose();
});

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
  expect(up.position.y-home.y).toBeCloseTo(1.6,1);
  expect((await t.query(api.presence.here,{reality:"main"}))[0]?.aircraft).toEqual(id);
  await expect(control({...board,command:"exit"})).rejects.toThrow(/BAD_POSITION/);
  vi.advanceTimersByTime(300);
  expect(await control({...board,command:"land"})).toMatchObject(start);
  await control({...board,command:"exit"});
  await control(board);
  vi.advanceTimersByTime(200);
  await control({id,command:"fly",stick:{...still,lift:1}});
  await user.mutation(api.presence.leave,{});
  expect(await t.query(api.presence.here,{reality:"main"})).toEqual([]);
  expect((await t.run(ctx=>ctx.db.get("objects",id)))?.position).toEqual(home);
  expect(await count()).toBe(before);
});
