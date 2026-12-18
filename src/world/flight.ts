import { aircraft, distance, exitPoint, still, type Pose } from "@/hooks/flight";
import { watchMe, watchObjects, watchPresence, worldTime, type WorldObject, type Presence } from "@/net";
import { pilot } from "./gameplay";
import { leavePresenceConfirmed } from "@/net/presence";
import { PRESENCE_TIMEOUT_MS } from "./people/rates";
import type { ObjectsLayer } from "./objects/ObjectsLayer";
import type { PeopleHookup } from "./people/hookup";
import type { Walker } from "./walker";
import type { ViewRig } from "./view/thirdPerson";

export function attachFlight(w: Walker, rig: ViewRig, layer: ObjectsLayer, people: PeopleHookup) {
  const REQUEST_WAIT_MS = 5000;
  const keys = new Set<string>();
  const hud = document.createElement("div");
  hud.style.cssText = "position:fixed;bottom:14%;left:50%;transform:translateX(-50%);padding:10px 16px;border-radius:14px;background:#102331ea;color:white;font:14px/1.55 system-ui;text-align:center;pointer-events:none;z-index:9;white-space:pre-line";
  hud.hidden = true;
  document.body.appendChild(hud);
  let me: string | undefined;
  let craft: WorldObject[] = [], pilots: Presence[] = [];
  let mounted: WorldObject | undefined;
  let target: Pose | undefined;
  let pending = false, pendingSince = 0, next = 0, epoch = 0;
  let inFlight: Promise<void> | null = null;
  let interrupted = false, clearing: Promise<void> | null = null, retryAt = 0;
  let interruptedCitizen: string | undefined, interruptedAt = 0, lastPilotAt = 0, clearedAt = 0;
  let oldMode = rig.mode;
  let notice = "", until = 0;
  let command: "fly" | "land" | "exit" = "fly";
  const shown = new Set<string>();
  const other = {x:0,y:0,z:0,heading:0};

  function reset(position?: { x: number; y: number; z: number }) {
    const berth = mounted?.position;
    const step = berth && (position ?? exitPoint(berth));
    epoch++;
    keys.clear();
    pending = false;
    if (mounted && berth && step) {
      layer.flight(mounted.id);
      w.standAt(step.x,step.z,berth.x,berth.z);
      rig.setMode(oldMode,true);
    }
    w.piloting = false;
    rig.own.seated = false;
    mounted = undefined;
    target = undefined;
    interrupted = false;
    command = "fly";
    hud.hidden = true;
  }
  const stops = [
    watchMe(user => {
      const previous = me;
      me = user?.id;
      if (previous !== me) {
        if (mounted || pending) interrupt(false, previous);
        else if (!interrupted) reset();
      }
    }),
    watchObjects(rows => {
      craft = rows.filter(o => !o.sand && aircraft(o));
      if (mounted && !craft.some(o => o.id === mounted?.id && o.updatedBy === mounted.updatedBy)) interrupt();
    }),
    watchPresence(rows => {
      pilots = rows.filter(r=>r.aircraft);
      const stale = pilots.find(r=>r.citizen===me && r.at>clearedAt && worldTime()*1000-r.at<30000);
      if (stale) {
        lastPilotAt = Math.max(lastPilotAt, stale.at);
        if (!mounted && !pending) interrupt(true);
      }
    }),
  ];
  function nearby() {
    if (!me || w.support || w.inCave || !w.grounded) return;
    return craft.filter(o => o.owner?.kind === "citizen" && o.owner.id === me && distance(w.feet,o.position) <= 3)
      .sort((a,b)=>distance(w.feet,a.position)-distance(w.feet,b.position))[0];
  }
  const axis = (a:string,b:string) => Number(keys.has(a))-Number(keys.has(b));
  function interrupt(stalePilot = false, citizen = me) {
    if (interrupted || (!stalePilot && !mounted && !pending)) return;
    interrupted = true;
    interruptedCitizen = citizen;
    interruptedAt = worldTime()*1000;
    keys.clear();
    w.piloting = true;
    void clearFlight();
  }
  function clearFlight() {
    if (!interrupted || clearing || performance.now() < retryAt) return clearing;
    const elapsed = worldTime()*1000-Math.max(lastPilotAt, interruptedAt);
    if (interruptedCitizen !== me || !interruptedCitizen) {
      if (elapsed >= PRESENCE_TIMEOUT_MS && (!inFlight || performance.now()-pendingSince >= PRESENCE_TIMEOUT_MS)) {
        try { reset(); } catch (error) { notice = String(error); }
      }
      return null;
    }
    if (inFlight && performance.now()-pendingSince < REQUEST_WAIT_MS) return null;
    clearing = (async () => {
      try {
        await leavePresenceConfirmed();
        clearedAt = Math.max(clearedAt, lastPilotAt, worldTime()*1000);
        reset();
      } catch (error) {
        notice = String(error);
        retryAt = performance.now()+2000;
        if (worldTime()*1000-Math.max(lastPilotAt, interruptedAt) >= PRESENCE_TIMEOUT_MS &&
            (!inFlight || performance.now()-pendingSince >= PRESENCE_TIMEOUT_MS)) {
          try { reset(); } catch (exitError) { notice = String(exitError); }
        }
      } finally {
        clearing = null;
      }
    })();
    return clearing;
  }
  function dispatch(o: WorldObject, action: "board" | "fly" | "land" | "exit") {
    pendingSince = performance.now();
    const flight = send(o,action);
    inFlight = flight;
    void flight.finally(() => {
      if (inFlight === flight) inFlight = null;
      if (interrupted) void clearFlight();
    });
  }
  async function send(o: WorldObject, action: "board" | "fly" | "land" | "exit") {
    const mine = epoch;
    pending = true;
    next = performance.now()+200;
    try {
      const pose = await pilot(o.id,action,action !== "fly" ? still : {
        forward:axis("KeyW","KeyS"), right:axis("KeyD","KeyA"),
        lift:axis("Space","ShiftLeft"), turn:axis("KeyQ","KeyE"),
      });
      lastPilotAt = Math.max(lastPilotAt, pose.at);
      if (mine !== epoch) return;
      if (action === "exit") { clearedAt = Math.max(clearedAt, pose.at); reset(pose.position); return; }
      if (interrupted) {
        if (action === "board") {
          mounted = o;
          oldMode = rig.mode;
        }
        return;
      }
      if (action === "board") {
        mounted = o;
        oldMode = rig.mode;
        w.piloting = true;
        w.feet.copy(pose.position);
        w.yaw = 0;
        rig.setMode("third",true);
      }
      target = pose;
      if (action === "land" && distance(pose.position,o.position)<0.001) command = "fly";
    } catch (err) {
      if (mine !== epoch) return;
      const refusal = err instanceof Error && /BAD_POSITION|already has a pilot|four flight/.test(err.message);
      if (mounted && !refusal) interrupt();
      else if (!mounted && !refusal) {
        mounted = o;
        oldMode = rig.mode;
        interrupt();
      } else if (!mounted) reset();
      notice = err instanceof Error && err.message.includes("four flight") ? "All four seats are in use."
        : err instanceof Error && err.message.includes("already has a pilot") ? "This craft already has a pilot."
        : "Flight unavailable. Stand beside your craft and try again.";
      until = performance.now()+3500;
      if (mounted && refusal) next = until;
    } finally { if (mine === epoch) pending = false; }
  }
  function down(e: KeyboardEvent) {
    if (interrupted) return;
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable=true]")) return;
    if (!mounted) {
      if (!pending && !e.repeat && e.code==="KeyF") {
        const o=nearby();
        if (o) dispatch(o,"board");
      }
      return;
    }
    if (e.code==="KeyL" && target && distance(target.position,mounted.position)<=2) command="land";
    if (e.code==="KeyF" && !e.repeat && target && distance(target.position,mounted.position)<0.001) command="exit";
    keys.add(e.code);
    if (e.code==="Space") e.preventDefault();
  }
  const up = (e: KeyboardEvent) => keys.delete(e.code);
  const blur = () => keys.clear();
  const hidden = () => { if (document.hidden) interrupt(); };
  const pagehide = () => interrupt();
  document.addEventListener("visibilitychange",hidden);
  window.addEventListener("pagehide",pagehide);
  window.addEventListener("keydown",down);
  window.addEventListener("keyup",up);
  window.addEventListener("blur",blur);

  return {
    update(dt:number) {
      const now = performance.now();
      if (interrupted) {
        if (!clearing && !document.hidden && now>=retryAt) void clearFlight();
        hud.hidden = false;
        hud.textContent = notice || "Flight interrupted. Waiting for presence to clear.";
        return;
      }
      if (!mounted || !target) {
        const o=nearby();
        const text=now<until ? notice : o ? "F  ·  Board "+o.name?.slice(12).trim() : "";
        hud.hidden=!text;
        if (text && hud.textContent!==text) hud.textContent=text;
        return;
      }
      if (!pending && now>=next) dispatch(mounted,command);
      const k=1-Math.exp(-dt*13);
      w.feet.lerp(target.position,k);
      w.yaw+=Math.atan2(Math.sin(target.heading-w.yaw),Math.cos(target.heading-w.yaw))*k;
      rig.own.seated=true;
      const p=mounted.position;
      const dx=p.x-w.feet.x,dz=p.z-w.feet.z;
      const d=distance(target.position,p);
      const angle=Math.atan2(-dx,-dz)-w.yaw;
      const arrow=["↑","↖","←","↙","↓","↘","→","↗"][(Math.round(angle*4/Math.PI)%8+8)%8];
      const cue=d<0.001 ? "F  Exit" : d<=2 ? "L  Land" : "Home "+arrow+" "+Math.hypot(dx,dz).toFixed(1)+" m";
      const text=(now<until ? notice+"\n" : "")+"Altitude "+w.feet.y.toFixed(1)+" m    ·    "+cue+"    ·    Pad "+p.y.toFixed(1)+" m\nWASD  Move    Q/E  Turn    Space  Climb    Left Shift  Descend    Release to hover";
      hud.hidden=false;
      if (hud.textContent!==text) hud.textContent=text;
    },
    draw() {
      // Run after the people layer samples its interpolation tracks.
      if (mounted) layer.flight(mounted.id,w.feet,w.yaw);
      if (!pilots.length && !shown.size) return;
      const active=new Set<string>();
      for (const r of pilots) {
        if (!r.aircraft || r.citizen===me || worldTime()*1000-r.at>=30000 ||
            !craft.some(o=>o.id===r.aircraft && o.updatedBy===r.revision)) continue;
        if (!people.poseOf(r.citizen,other)) continue;
        active.add(r.aircraft);
        layer.flight(r.aircraft,other,other.heading);
      }
      for (const id of shown) if (!active.has(id) && id!==mounted?.id) layer.flight(id);
      shown.clear();
      for (const id of active) shown.add(id);
    },
    dispose() {
      interrupt();
      stops.forEach(stop=>stop());
      document.removeEventListener("visibilitychange",hidden);
      window.removeEventListener("pagehide",pagehide);
      window.removeEventListener("keydown",down);
      window.removeEventListener("keyup",up);
      window.removeEventListener("blur",blur);
      hud.remove();
    },
  };
}
