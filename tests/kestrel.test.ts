// @vitest-environment node
import { expect,test } from "vitest";
import plan from "../builds/kestrel/plan.json";
import { LAW } from "../convex/law";
import { aircraft } from "../src/hooks/flight";
import { meshStats } from "../src/hooks/mesh";
import { checkPlanShape } from "../src/hooks/plan";
import { checkPlacements } from "../src/hooks/placement";
import { groundHeight } from "../src/hooks/terrain";
import { runJsRecipe } from "../src/server/jsRecipe";
import { writeGlb } from "../src/server/glb";

test("Kestrel passes the recipe, placement and flight checks",async()=>{
  const law=LAW.natural.building;
  const shape=checkPlanShape(plan,law);
  expect(shape.refusals).toEqual([]);
  const r=await runJsRecipe(plan.calls[0]!.source!,{timeMs:8000,memoryBytes:law.sandboxMemoryMb*1024*1024,maxTriangles:12000,maxVertices:36000});
  if(!r.ok) throw Error(r.error);
  const mesh=meshStats(r.mesh);
  const placed=checkPlacements({
    calls:plan.calls as import("../src/hooks/plan").HookCall[],
    meshes:new Map([["kestrel",{...mesh,slots:mesh.slots.map(s=>s.slot),bytes:writeGlb(r.mesh,"kestrel").byteLength}]]),
    materials:new Map([...shape.materials].map(([id,m])=>[id,m.graph])),
    authorName:"",site:null,requireSite:false,protectedThings:LAW.civil.protected,existing:new Map(),handlesTaken:new Set(),
    worldRadius:LAW.natural.movement.worldRadiusMeters,law,groundAt:groundHeight,
  });
  expect(placed.refusals).toEqual([]);
  const o=plan.calls.at(-1)!;
  const [x,y,z]=o.position!;
  expect(aircraft({name:o.name,mesh,visibility:"public",position:{x:x!,y:y!,z:z!}})).toBe(true);
});
