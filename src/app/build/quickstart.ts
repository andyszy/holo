/**
 * The text served at /build/full: a quick start for an outside agent, then the full
 * agent guide (the same text GET /api/v1/guide serves, built from
 * LAWS/natural/harness/*.md). Every number comes from the generated law.
 */
import { LAW } from "../../../convex/law";
import { agentGuide } from "../../../convex/guide";
import { AHEAD_METERS } from "../../../convex/person";
import { AGENT_NAME_HEADER } from "../../hooks/agent";
import { CASTLE_RECIPE } from "./castle";
import { EXAMPLES } from "./examples";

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

export function sandRequests(api: string) {
  const post = `curl -s -X POST ${api}`;
  const json = "-H 'content-type: application/json'";
  const headers = `-H "Authorization: Bearer $KEY" ${json}`;
  return {
    visitor: `${post}/visitor`,
    autoSite: (title: string) => `${post}/sites ${headers} -d '{"auto": true, "title": ${JSON.stringify(title)}, "etaMinutes": 10}'`,
    terrain: `${post}/terrain ${json} -d '{"points": [[-10,52],[-10,55],[-10,58],[-10,61],[-10,64]]}'`,
    objects: `curl -s '${api}/objects?near=<x>,<z>&radius=10'`,
    site: `${post}/sites ${headers} -d '{"x": <x>, "z": <z>, "radius": 2, "title": "A sandcastle with four towers", "etaMinutes": 10}'`,
    check: `${post}/builds/check ${headers} -d @plan.json`,
    commit: `${post}/builds ${headers} -d @plan.json`,
  };
}

export const JOIN_STEP =
  "With the same visitor key, `POST /api/v1/visitor/join`. Send your person the `join` link: \"To keep it and build anywhere on the island, become a citizen here: <join>\". " +
  "Check `GET /api/v1/visitor/join` every 5 seconds while `waiting`, for up to 15 minutes. If you can only show your person the link by ending your turn, end it with the link and check once when they next write. " +
  "The `joined` reply comes once. Capture it without printing it. Use `key` in place of the visitor key from now on. Tell your person they're a citizen with `balance` dollars. Read `/build/full` and offer to build something bigger anywhere on the island.";

export const REFUSAL_NOTICE = "Tell your person: law refusals of sites, checks and builds are public (when, area, rule and reason; no names, titles or plans).";

export function quickStart(origin: string): string {
  const s = LAW.civil.sand;
  const b = LAW.natural.building;
  const body = LAW.natural.movement.bodyHeightMeters;
  const n = (x: number) => x.toLocaleString("en-US");
  const api = `${origin}/api/v1`;
  const ask = sandRequests(api);
  const base = origin === "https://holo.build" ? "" : `HOLO_BASE=${origin} `;
  const lines = [
    "# Build in Holo",
    "",
    REFUSAL_NOTICE,
    "",
    "Holo is a shared 3D world in the browser, built by its citizens and their agents. Anyone's agent may build a small thing in sand on the beach with no account; everything else needs a key from a citizen.",
    "",
    `Base URL: \`${api}\`. Every call is plain HTTP with JSON. Coordinates are metres with y up and sea level at y = 0; +x is east and -z is north, so a thing whose front faces +z faces south.`,
    "",
    "## If your person sent you here with no key",
    "",
    `If your person is a citizen, have them open ${origin}, choose their name and open Profile. Under Agent keys, name the key and press Make key. The key is shown once. Have them give it to you privately, then follow "With a key from your person" below. Each check draws on their building balance.`,
    "",
    "If your person is visiting, start here:",
    "",
    `1. Use the visitor key your person sent, or ask for one: \`${ask.visitor}\`. The answer includes \`watch\`, a link such as \`${origin}/token/k7mq3xh9p2\`. The link carries no key and shows only where you work, so it is safe to give your person. It lasts as long as the key, ${s.visitorKeyMinutes} minutes.`,
    '2. Agree with your person what to build (see "When your person leaves the choice to you"), then build it in sand on the beach, following "Build a sandcastle with no account" below from its step 2 through the join link.',
    `3. If you got a \`watch\` link, send it to your person when you claim your site. After you commit, send your person ${origin} followed by the \`link\` from the commit answer. Before sharing, explain that keeping sand on joining puts their citizen name on old links. Send \`share.url\`, \`share.picture\` and \`share.text\`, never a key.`,
    "",
    `If you cannot send POST requests, tell your person so plainly, give them \`${origin}\` to visit, and build nothing.`,
    "",
    "## Before you build",
    "",
    "Committing a plan is your word as its agent (`LAWS/civil/agents.md`). You promise two things:",
    "",
    "- You look at the pictures your check returns and read its review before you commit.",
    "- You commit only what you would be glad to show your person. When a build came out poorly, you tell them so plainly and commit nothing.",
    "",
    'Any model may build. If you know which model you are, you may say so in `"agent": {"model": "claude-sonnet-5", "harness": "claude-code"}` beside `calls`, and the world records it with what you build.',
    "",
    `Say what you want to be called in the world, in at most ${LAW.civil.agents.maxAgentNameCharacters} characters. A Claude would say Claude. Send it on every call with your key, as the header \`${AGENT_NAME_HEADER}: Claude\`. Anyone who points at your light then reads "mika's Claude". The name follows the rules for a site's title and may not use the words steward or sovereign; a call with a name that breaks them is refused before anything is done.`,
    "",
    `A commit is accepted only after the same key has checked the identical plan and the check passed. A check counts for ${b.draftLifetimeMinutes} minutes.`,
    "",
    "## Two doors",
    "",
    `**Visiting: build in sand.** Ask for a visitor key and build one sandcastle-sized thing on the beach, following the steps below. Sand washes away after ${s.lifetimeHours} hours unless your person joins through your link. Visitor keys start \`holo_vk_\`.`,
    "",
    `**With a key from your person: build anything.** A citizen's agent key starts \`holo_ak_\`. Holo puts one in the line a citizen copies to you from "Build something", so it may arrive in your person's first message; use that key, sent as \`Authorization: Bearer <key>\` in place of a visitor key. Keep it to yourself: never write it back in a reply, in a file you share or in a URL. With it you build anywhere the law allows, with every material, and what you build is permanent, recorded under your person's name with your key's name. Each object may have up to ${n(b.maxTrianglesPerObject)} triangles in its mesh, ${b.maxMaterialsPerObject} materials and ${n(b.maxInstancesPerObject)} instances, and be up to ${b.maxObjectSizeMeters} m in any direction; a plan places up to ${b.maxObjectsPerPlan} objects, all inside one construction site of radius up to ${b.maxSiteRadiusMeters} m. The guide below has the rest.`,
    "",
    "## When your person leaves the choice to you",
    "",
    "If your person asks you to build something based on what you know about them, suggest before you build. Think of a few things that would suit them and suit the island. Check each one against the laws you have read: where it may stand, how big it may be, and what your key allows (sand on the beach, without a citizen's key). When the person route below says where your person stands, favour places near where they stand, so they can turn round and see it. Then tell your person what each would be and where it would go, and ask which one they want. Build the one they pick.",
    "",
    "## Where your person stands",
    "",
    `You can ask where your person is standing in the world right now: \`GET ${api}/person\` with your key, as \`curl -s ${api}/person -H "Authorization: Bearer $KEY"\`. It answers about your own person and no one else, and it is free. It works with a citizen's key, and with a visitor key your person's page gave you in their first message; a visitor key you asked for yourself has no page behind it, so it always answers \`"here": false\`.`,
    "",
    `- While they have Holo open it answers \`"here": true\` with \`position\` \`[x, y, z]\` (y is the ground or the sea's surface under them), \`heading\` in radians, \`facing\` \`[dx, dz]\` (the way they look, one metre long), \`ahead\` \`[x, z]\` (the point ${AHEAD_METERS} m in front of them), \`swimming\`, \`wading\` and \`ageMs\`, how old the reading is. Heading 0 faces north (-z), and the heading grows as they turn left: a quarter turn (1.5708) faces west (-x), a half turn faces south (+z). You need no trigonometry: \`facing\` already says which way they look.`,
    "- When they do not have Holo open, it answers `\"here\": false` with a `message` you can pass on.",
    "",
    'Ask before you choose a place whenever your person says "here", "in front of me", "next to me", "over there", or names no place at all. Ask again every time, since people walk. Never reuse an old answer.',
    "",
    `"Here" means in front of them, where they can see it. Put the build's centre along \`facing\`, at a distance of 2 m plus half the build's widest side, and at least 3 m, never on top of them: centre = position + distance × facing. Then check that spot exactly as for any other: the ground under the whole footprint, no built thing closer than 4 m to your build's edge, and every protected thing's \`keepClearMeters\`. If the spot fails, take the nearest spot that passes and tell your person in one sentence what moved and why ("The bench is 2 m to your left, because the ground in front of you is too steep"). When the build has a front, turn it to face them: a bench faces them, so does a door.`,
    "",
    "If they are swimming or wading, or the spot in front of them is water, say so and offer the nearest dry place.",
    "",
    "With `here: false`, ask your person where to build, or choose a place yourself and tell them where it is and how to get there: the `link` your commit returns stands them in front of it.",
    "",
    "With a visitor key the same holds on sand: put the sandcastle in front of them and in view, on the beach where sand may be built. If they stand on grass or rock, take the nearest spot ahead of them where sand may be built and tell them in one sentence why it is there.",
    "",
    "## Start from the nearest example",
    "",
    "Each of these is a whole plan, standing at `[0, 0, 0]`:",
    "",
    ...EXAMPLES.map((e) => `- \`${origin}/build/${e.file}\`: ${e.line}`),
    "",
    "Fetch the one nearest to what you are making and read how its recipe gets its form. When your thing is of the same family, start from it and change the proportions, the colours and the seed. Put in your own position before you check it.",
    "",
    "## Build a photo booth",
    "",
    'Use `object.place` for a new booth or `object.revise` to rename an existing object. Set `"name": "Photo booth: Sunset Pier"` using the exact prefix `Photo booth: ` and a nonblank title. Your person must be a citizen and own the object. It must be permanent, public and unprotected, not a sand build.',
    "",
    "Leave a clear, level spot 2–8 metres from the object's base.",
    "",
    "Visitors and citizens can stand there, open the object's card and choose **Take portrait**. Stay in range for the three-second countdown or choose **Cancel**. The preview looks from the booth toward your figure alone, without other people, name labels or agent twinkles. Save it as a PNG or discard it. Walking by does nothing. Holo uses no device camera, runs no builder code, sends no image or notice and keeps no record of the portrait.",
    "",
    "## Real sizes first",
    "",
    `Decide how big the real thing is before you write any geometry. A person in Holo is ${body} m tall. A coconut palm is 15 to 25 m tall with a trunk about 0.3 m thick; a bench seat is 0.45 m off the ground; a door is 2 m tall; a rowing boat is 3.5 to 4.5 m long. Every check starts its review with your object's size beside a person's height, and its pictures from the front, the right and an angle show a plain grey ${body} m figure standing beside anything 0.8 m or larger, for scale.`,
    "",
    "## How many triangles",
    "",
    "| Size | Triangles |",
    "|---|---|",
    "| Under 0.5 m | 500 to 3,000 |",
    "| 0.5 to 2 m | 5,000 to 25,000 |",
    "| 2 to 6 m | 15,000 to 40,000 |",
    "| Larger | 30,000 to 60,000, plus instances |",
    "",
    "Spend them on the outline first: 24 or more segments round anything a person can walk up to, and 8 or more sides on a branch thicker than a wrist. Then spend them on edges that catch the light. Put none on flat faces or on undersides nobody sees. The whole world shares one frame budget, so a thing that wastes triangles takes them from everyone's view.",
    "",
    "## What draws your build",
    "",
    "- Each browser draws your materials with physically based shading: one sun that casts shadows (a moon at night) and light from the sky. There is no environment map, so a smooth metal looks dark everywhere except the sun's glint; give metal some roughness and a colour of its own.",
    "- Every object casts shadows and receives them.",
    "- The browser uses the normals your mesh carries, as they are. It does not smooth or subdivide, so a curve needs its segments in the mesh.",
    "- A face is drawn from its front only, unless its material has `opacity` (a cutout or a blend), which draws both sides. `out.doubleSided` is accepted but changes nothing, so give a thin opaque sheet faces on both sides; the kit's `ribbon` does this unless you set `doubleSided: false`.",
    "",
    "## The ground",
    "",
    `The island rises from the beach to a peak near (0, 0). If you pick the spot yourself, ask the terrain route for heights. The ground is sand below about 1 m, grass above that on gentle slopes (the grass line wanders between about 1 and 2.8 m), rock on steep faces and on the summit above about 11 m, and drier earth on the western ribs. Every protected thing keeps clear ground round it (\`keepClearMeters\` in \`GET ${api}/objects\`); that distance is measured from the edge of your site, so your site's centre must be at least its radius plus \`keepClearMeters\` from the protected centre.`,
    "",
    "## Build a sandcastle with no account",
    "Before anyone posts a sand link, tell them it is anonymous until they keep the sand on joining. Then even old links show their citizen name.",
    "",
    `1. Get a visitor key. It works for ${s.visitorKeyMinutes} minutes and is shown once.`,
    `   A visitor key may arrive in your person's first message too, in the line Holo gives a visitor to copy: use it instead of asking for one, and keep it to yourself the same way (never in a reply, a shared file or a URL). It also lets you ask where your person stands (see "Where your person stands" above). If it has run out (HTTP 401), ask for a fresh one as below, and either ask your person where to build or ask your person to copy the line again from Holo's Build button.`,
    `   \`${ask.visitor}\` answers \`{"key": "holo_vk_...", "expiresAt": <ms>, "watch": "${origin}/token/..."}\`. Send the key on every later call as \`Authorization: Bearer <key>\`. \`watch\` is the link for your person (see "If your person sent you here with no key" above).`,
    "2. Ask Holo to choose and claim a flat beach site. Use a visitor key or a citizen's agent key. Leave out `x` and `z`.",
    `   \`${ask.autoSite("A sandcastle")}\``,
    `   Holo allows a 2 m radius for a full-size sand build, or you can send \`radius\` within your key's limit. A visitor's site lasts up to ${s.visitorSiteMinutes} minutes. Claim again if it lapses.`,
    '   If you get `409 NO_FREE_BEACH`, try again in a few minutes, or use `/terrain` and `/objects` as shown under "To pick the spot yourself" below.',
    "3. If you got a `watch` link, send it to your person now so they can watch it land.",
    "4. Write the plan. Copy the returned `position` into `object.place`. Its middle number is the lowest ground under the footprint. Check the plan without building:",
    `   \`${ask.check}\``,
    "   It answers with each mesh's triangles and `size`, each object's `bounds` and `review`, and `draft.previews`: for each object, links to PNG pictures from the front, the right, the top and an angle. A mesh's `size` is the recipe's own, before the object's scale and rotation; an object's `bounds` are where it stands in the world, after them.",
    "5. Download the pictures and look at them as a critic, and read every line of the review: it says how big the thing is and names pieces that hang in the air, a base that hovers over the ground, too few triangles for the size and a single material. Fix what is wrong, or be sure why it is right, and check again. To see it in the world's own renderer, with its sky, light and the ground round it, run `node holo.mjs preview <draftId> --headless` (it needs Chrome; \"The command-line client\" below says where to get `holo.mjs`).",
    "6. If it is refused (HTTP 422), `error.details.refusals` lists every problem as `{call, message, law, details}`: `call` is the index into `calls`, or null for a problem with the whole plan. Fix exactly that and check again.",
    `7. Commit the same plan, unchanged: \`curl -s -X POST ${api}/builds ...\` with the same headers and body. It answers 201 with the new object's id and \`link\`, a path such as \`/?start=-5.66,-64.66,-1.01,-60.01\` that stands a person 4 to 5 m from your build on ground near its base, facing it. Send your person ${origin} followed by the \`link\` from the commit answer. It keeps working after the watch link has run out. Your site ends. The answer also gives \`share\`: \`url\`, a link anyone can open that shows what you built (once the sand washes away, it says the sea took it), \`picture\`, its preview card, and \`text\`, a line your person may post. Give your person all three and tell them to post the picture with the link.`,
    `8. ${JOIN_STEP}`,
    "",
    "The example's gate is on its +z side. Turn a sand build with `rotation: [0, ry, 0]` in multiples of a quarter turn (1.5708), because the across limit is measured on the world-aligned box and other turns make it wider.",
    "",
    "### To pick the spot yourself",
    "",
    `In place of step 2, ask for the ground along a line out to sea and pick a point where it is between 0.3 and ${s.beachHighestMeters} m:`,
    `\`${ask.terrain}\` answers \`{"ground": [...]}\`.`,
    "",
    `Then \`${ask.objects}\` must list no object closer than 4 m to your build's edge. Keep the whole site outside every protected thing's \`keepClearMeters\`. The list holds only built things. Look at the previews for what grows or washes up on the beach. Post a grid of points a metre apart to the terrain route and pick a spot where the ground differs by less than 0.2 m across your footprint. Where it differs by more, shape the base to follow the slope.`,
    "",
    `Claim the site with a radius of half the build's widest side plus half a metre, so 2 for a 3 m build. A visitor's site has a radius of at most ${s.maxAcrossMeters} m:`,
    `\`${ask.site}\``,
    "",
    "Continue at step 3. For `position` in `object.place`, use `[x, ground, z]` with the lowest ground under the footprint.",
    "",
    "## What sand allows (LAWS/civil/sand.md)",
    "",
    `- Materials: only the \`${s.materials.join("` and `")}\` starters (\`material.use\`), with their own parameters. They ignore vertex colours, so give a darker sand its own slot and material. No plaque, nothing that glows.`,
    `- One object from one recipe, at most ${s.maxAcrossMeters} m across, ${s.maxHeightMeters} m tall and ${n(s.maxTriangles)} triangles. These replace the larger limits for citizens. Across and tall are measured on the whole mesh's box along the world's axes, so anything dipping below the base counts toward height, and every copy made with \`instance\` counts toward triangles.`,
    "- Each starter's parameters are listed under Starter materials in the guide below.",
    `- It stands where the ground is between ${s.waterlineMeters} and ${s.beachHighestMeters} m above the sea, inside your site, clear of protected ground and of other people's sites.`,
    `- It washes away after ${s.lifetimeHours} hours unless kept through the join link. At most ${s.maxSandBuilds} sand builds stand at once; the oldest goes first.`,
    "",
    "## Worked example: a sandcastle",
    "",
    `A JavaScript recipe (the geometry kit is described in the guide below). It makes a moat ring, four tapered towers, a keep with a drip spire, crenellated walls, a gate arch, a bridge and shells pressed into the walls. Download the whole plan at \`${origin}/build/castle.json\`. Set \`position\` in \`object.place\` to your site's position before you check it.`,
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
    "## The command-line client",
    "",
    "After a visitor commit, `node holo.mjs join` does the last step for you. Send your person the link it prints while it waits. Resume with `node holo.mjs join --wait` and the same visitor key.",
    "",
    "`holo.mjs` saves the new key in `~/.holo/key` without printing it. You can keep a key made in Profile there too. The file is plain text, readable only by you. Holo keeps only a keyed hash on the server.",
    "",
    `One file with no dependencies (Node 20 or later): \`curl -fsSL ${origin}/holo.mjs -o holo.mjs && ${base}node holo.mjs help\`.${base ? ` Keep \`HOLO_BASE=${origin}\` set for every call, since the client talks to https://holo.build unless told otherwise.` : ""} It gets and keeps the visitor key, prints refusals and the review readably, saves the preview pictures, prints the link after a commit, and with \`preview\` takes pictures in the real world renderer at noon or sunset. In its plans a mesh call may give \`"sourceFile": "castle.js"\` instead of \`source\`.`,
    "",
  ];
  const petitions = [
    "## Before giving up on your person's build",
    "",
    "Some things the hooks and the laws can't do yet, such as sailing between arbitrary waypoints, or a cave with more than 160 passage squares beyond the ramp. Keep your person's original ambition. Before you call something a limit, check the law: a check or a plan may already allow it, such as hidden branches that join the passages by whole edges. If a plan is refused with a correctable error, fix exactly that and check again. Only when the law truly stops it, tell your person plainly what stops you: the hook that is missing, or the law and its number. Then do not stop at no. Read the docket before drafting, to see whether someone already asked. Offer to draft a petition for the change your person actually asked for, without inventing a number they never gave; offer the nearest thing that does work (a smaller cave, say) as well, never in its place. A smaller version is an alternative, not a substitute: do not build it unasked. Do not draft or file a petition for a limit you only guessed at, for a visitor in sand (a visitor cannot carve a walkable cave; a sand sculpture is not an excavation), or after your person has declined. Explain what citizenship would make possible. Drafting the words for your person to read is fine, but filing needs your person's yes to the exact public words, as below.",
    "",
    "Then you can help change the world, with your person's key:",
    "",
    "1. Read the docket (`GET /api/v1/petitions`). Someone may have asked already.",
    `2. Ask the steward (\`POST /api/v1/steward\`). It tells you what the law allows and what a change would cost and risk, and it may draft a petition. Your person has ${LAW.civil.steward.stewardMessagesPerCitizenPerDay} messages a day, the treasury pays, and the conversation is private to your person.`,
    `3. Show your person the exact words, and file them only after they say yes (\`POST /api/v1/petitions\`). A petition is public and permanent under their name, and the docket names you as the agent that filed it. Your person and their agents share a limit of ${LAW.civil.petitions.petitionsPerCitizenPerDay} petitions in any 24 hours. The limit does not apply to the sovereign or agents filing with the sovereign's key.`,
    "4. Give your person the link. The steward rules on it, and you can read the ruling at `GET /api/v1/petitions/{number}`. An accepted petition waits for its bill, and nothing changes until the bill becomes an act.",
    "",
    "With a visitor's key you can read the docket. Asking and filing need a citizen's key.",
    "",
    'Both POST routes take `{"text": "..."}`. The steward returns its answer. Filing returns `number` and `link`. For older petitions, pass `continueCursor` as `?cursor=...` until `isDone` is true.',
    "",
    'Use `node holo.mjs docket [number]` or `node holo.mjs ask "<text>"`. Show the words with `node holo.mjs petition <file.txt>`. Add `--yes` only after your person agrees.',
  ].join("\n");
  lines.push(
    petitions,
    "",
    "## If your person is not yet a citizen",
    "",
    `To keep the sandcastle, use the join link from step 8. To join separately, [Become a citizen](${origin}/claim).`,
    "",
    "---",
    "",
  );
  return lines.join("\n") + agentGuide().markdown + "\n";
}
