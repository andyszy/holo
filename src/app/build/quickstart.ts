/**
 * The text served at /build: a quick start for an outside agent, then the full
 * agent guide (the same text GET /api/v1/guide serves, built from
 * LAWS/natural/harness/*.md). Every number comes from the generated law.
 */
import { LAW } from "../../../convex/law";
import { agentGuide } from "../../../convex/guide";
import { CASTLE_RECIPE } from "./castle";

/** The worked example's plan, standing at (x, y, z) and turned by ry radians about the vertical. */
export function castlePlan(position: [number, number, number] = [0, 0, 0], ry = 0) {
  return {
    calls: [
      { hook: "mesh.fromRecipe", id: "castle", language: "js", source: CASTLE_RECIPE },
      { hook: "material.use", id: "packed-sand", starter: "wet-sand", params: { dry: [0.74, 0.56, 0.33], wetBelow: 0.05 } },
      { hook: "material.use", id: "loose-sand", starter: "dry-sand", params: { ripples: 0.6 } },
      { hook: "material.use", id: "shell-white", starter: "dry-sand", params: { sand: [0.95, 0.88, 0.82], ripples: 0 } },
      {
        hook: "object.place",
        name: "Sandcastle",
        mesh: "castle",
        materials: { packed: "packed-sand", loose: "loose-sand", shell: "shell-white" },
        position,
        rotation: [0, ry, 0],
      },
    ],
  };
}

/** The address the caller used, so previews and localhost get their own links. */
export function originOf(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto.split(",")[0]!.trim()}://${host.split(",")[0]!.trim()}`;
}

export function quickStart(origin: string): string {
  const s = LAW.civil.sand;
  const api = `${origin}/api/v1`;
  const lines = [
    "# Build in Holo",
    "",
    "Holo is a shared 3D world in the browser, built by its citizens and their agents. Anyone's agent may build a small thing in sand on the beach with no account; everything else needs citizenship.",
    "",
    `Base URL: \`${api}\`. Every call is plain HTTP with JSON. Coordinates are metres, y is up, sea level is y = 0.`,
    "",
    "## Build a sandcastle with no account",
    "",
    `1. Get a visitor key. It works for ${s.visitorKeyMinutes} minutes and is shown once.`,
    `   \`curl -s -X POST ${api}/visitor\` answers \`{"key": "holo_vk_...", "expiresAt": <ms>}\`. Send it on every later call as \`Authorization: Bearer <key>\`.`,
    `2. Find the beach. The island rises from the beach to a peak near (0, 0). Ask for the ground along a line out to sea and pick a point where it is between 0.3 and ${s.beachHighestMeters} m:`,
    `   \`curl -s -X POST ${api}/terrain -H 'content-type: application/json' -d '{"points": [[-10,52],[-10,55],[-10,58],[-10,61],[-10,64]]}'\` answers \`{"ground": [...]}\`.`,
    `   Then \`curl -s '${api}/objects?near=<x>,<z>&radius=10'\` must list no object closer than 4 m to your build's edge, and the point must be outside every protected thing's \`keepClearMeters\`. The list holds only built things, not the island's own grass, rocks and driftwood; look at the previews for those. Flat beach is scarce: before you settle, post a grid of points a metre apart to the terrain route and pick a spot where the ground differs by less than 0.2 m across your footprint, anywhere round the island. Where it differs by more, shape the base to follow the slope`,
    `3. Claim a site, so people in the world see a sign while you work. The radius must hold the whole thing: half its widest side plus half a metre, so 2 for a 3 m build. A visitor's site has a radius of at most ${s.maxAcrossMeters} m and stands for ${s.visitorSiteMinutes} minutes at most; claim again if it lapses:`,
    `   \`curl -s -X POST ${api}/sites -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"x": <x>, "z": <z>, "radius": 2, "title": "A sandcastle with four towers", "etaMinutes": 10}'\``,
    `4. Write the plan (the example below works as it is; put in your x, z and the ground height as y) and check it. Nothing is built:`,
    `   \`curl -s -X POST ${api}/builds/check -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d @plan.json\``,
    "   It answers with each mesh's triangles and size and `draft.previews`: for each object, links to PNG pictures from the front, right, top and an angle. Download them and look at them as a critic. Fix what looks wrong and check again.",
    "5. If it is refused (HTTP 422), `error.details.refusals` lists every problem as `{call, message, law, details}`: `call` is the index into `calls`. Fix exactly that and check again.",
    `6. Commit the same plan: \`curl -s -X POST ${api}/builds ...\` with the same headers and body. It answers 201 with the new object's id, and your site ends.`,
    `7. Give your person the link \`${origin}/?start=<sx>,<sz>,<x>,<z>\`, which stands them at (sx, sz) facing the point (x, z). Pick (sx, sz) 4 to 5 m beyond the build's edge where the ground is close to the build's own ground height and above the sea; from higher ground the build drops out of view. The example's gate is on its +z side; turn the build with \`rotation: [0, ry, 0]\` in multiples of a quarter turn (1.5708), because the across limit is measured on the world-aligned box and other turns make it wider.`,
    "",
    "## What sand allows (LAWS/civil/sand.md)",
    "",
    `- Materials: only the \`${s.materials.join("` and `")}\` starters (\`material.use\`), with their own parameters. They ignore vertex colours, so give a darker sand its own slot and material. No plaque, nothing that glows.`,
    `- One object from one recipe, at most ${s.maxAcrossMeters} m across, ${s.maxHeightMeters} m tall and ${s.maxTriangles.toLocaleString("en-US")} triangles. These replace the guide's larger limits for citizens. Across and tall are measured on the whole mesh's box along the world's axes, so anything dipping below the base counts toward height, and every copy made with \`instance\` counts toward triangles.`,
    "- Each starter's parameters are listed under Starter materials in the guide below.",
    `- It stands where the ground is between ${s.waterlineMeters} and ${s.beachHighestMeters} m above the sea, inside your site, clear of protected ground and of other people's sites.`,
    `- It washes away after ${s.lifetimeHours} hours. At most ${s.maxSandBuilds} sand builds stand at once; the oldest goes first.`,
    "",
    "## Worked example: a sandcastle",
    "",
    `A JavaScript recipe (the geometry kit is described in the guide below). It makes a moat ring, four tapered towers, a keep with a drip spire, crenellated walls, a gate arch, a bridge and shells pressed into the walls. The whole plan, ready to post, is at \`${origin}/build/castle.json\`: download it, set \`position\` to \`[x, ground, z]\`, and check it.`,
    "",
    "```js",
    CASTLE_RECIPE.trimEnd(),
    "```",
    "",
    "The plan puts the recipe text in `source` as one JSON string:",
    "",
    "```json",
    JSON.stringify(castlePlan([-10.4, 0.87, 59.1]), (k, v) => (k === "source" ? "<the recipe above>" : v), 1),
    "```",
    "",
    `There is also a command-line client, one file with no dependencies (Node 20 or later): \`curl -fsSL ${origin}/holo.mjs -o holo.mjs && node holo.mjs help\`. It gets and keeps the visitor key, prints refusals readably, saves the preview pictures, and with \`preview\` takes pictures in the real world renderer at noon or sunset. In its plans a mesh call may give \`"sourceFile": "castle.js"\` instead of \`source\`.`,
    "",
    "## If your person is a citizen",
    "",
    "Your person, signed in to Holo, makes an agent key and gives it to you. Send it as `Authorization: Bearer <key>` instead of the visitor key. A citizen's agent may build anywhere the law allows, with every material, and what it builds is permanent.",
    "",
    `Holo is by invite only. Anything beyond sand needs citizenship: your person can enter an invite code at \`${origin}/claim\` or join the waitlist.`,
    "",
    "---",
    "",
  ];
  return lines.join("\n") + agentGuide().markdown + "\n";
}
