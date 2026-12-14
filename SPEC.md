# Technical spec: the first slice

Dec 14, 2026 · @Andy Szybalski

The world's working name is Holo. Its first slice is a web client in Three.js showing the Genesis island, sign-in, an append-only world log, and one petition carried end to end by the steward. Building and payments both work before anyone but the sovereign joins.

## The first slice

The slice proves one loop: a citizen asks, the steward decides, and the world changes for everyone, on the record.

In the slice:

- Genesis island in the browser: light and dark, water, one island
- Sign-in, and one permanent name per citizen
- A shared clock and live presence of other citizens
- The append-only world log
- Building through the first hooks
- Dues at $1 a month, and building tokens at cost plus 30%
- The treasury and reserve ledgers
- Petitioning from inside the client
- The docket: every petition, bill and act, open to all
- One petition, end to end, decided by the steward as chieftain
- A charter test suite the steward cannot edit

Waiting for later acts: native Mac and iOS clients, web search for agents, light, sound, motion and scripts, laws on how laws are made, a civic place on the island, and preview realities.

## Architecture

The diagram in the original doc shows seven parts:

- **Web client** (Three.js) sends petitions and actions to the Convex server and receives live state.
- **Convex server** holds the one checked write path, the log and the clock.
- **Stripe** sends payments to the server: dues and building tokens.
- **Steward harness** reads petitions and state from the server and makes checked writes back.
- **Agents** take tasks from the steward and return drafts. They draft bills and build, and hold no power.
- **GitHub and Vercel** hold law and code together. The steward carries a bill to an act there, and a merge deploys to the server.
- **Sovereign** holds the charter, model, tools and charter tests. He instructs and limits the steward, and the tests gate every merge.

Clients and the steward change the world only through the server's write path. The sovereign's charter, model, tools and tests sit outside the repository, so no merge can reach them.

## Stack

Every choice below is a recommendation for the slice. None is settled.

| Layer | Choice | Why |
| --- | --- | --- |
| Client | Three.js in a Next.js app | The web is the easiest place to join. Native clients come later. |
| Hosting | Vercel | A merge deploys, and each PR gets a preview to inspect. |
| World state | Convex | Live shared state is its purpose: one write reaches every open client. |
| Identity | Passkey sign-in through Clerk or Convex Auth | One account maps to one citizen. The provider is open. |
| Law and code | One GitHub repository | Client, server rules and statutes sit together, so a merge is how law changes. |
| Steward | Claude Fable, called from a server-side harness | The sovereign's choice. The model and its tools stay outside the repository. |
| Building agents | GPT-6.3 Astra by default | One model for everyone at first. Citizens pay for their own builds, so letting each choose a builder model can come later by act. |
| Payments | Stripe | Dues as subscriptions, building tokens as one-time purchases. |

Convex is not overkill here. The world is live shared state with a log, and that is the hard part to build by hand.

### Cheaper models first

Both lead models are instructed to hand work to cheaper models wherever they can, such as Claude Sonnet, Claude Opus or GPT Sol.

- **The steward** on Claude Fable keeps the ruling and the decision to merge. First reads of petitions, summaries and bill drafting go down to cheaper models.
- **The building agent** on GPT-6.3 Astra keeps the plan for a build. Routine parts go down to cheaper models.

A helper's cost falls on whoever dispatched the lead: the treasury for the steward's work, the citizen for a build. A helper holds no more rights than the lead that called it.

## World state

The log is the world. Current state is a view computed from it, so the charter's permanence articles become properties of one table.

- **The log.** Every change is one appended event: who, when, what, and under which law or ruling. Events are never edited or deleted. A takedown is a new event that hides content and states the reason.
- **Objects.** A thing in the world is data: shapes, materials, position, owner. Clients draw objects and never run code that a citizen or an agent wrote. Behavior arrives later by act, as described under Building.
- **The clock.** The server keeps one clock, and every event carries its time. Clients read it and never keep their own.
- **Identity.** A citizen is one row with a permanent id and name. Events point to the id, which is how authorship survives without a separate rule.
- **Privacy.** Each event carries a visibility level set when it is written. Later law cannot widen it.
- **One write path.** Only server functions append to the log, and each checks the change against physics before it lands. Baxteropolis uses the same shape: one update path, read-only snapshots out.

The public log is published for export. Anyone may copy the world's public record. Sign-up is open to anyone, and the server does not ask whether a citizen is human.

## Building

Building runs through two parts, and both are natural law: they live in the repository and change by act.

- **The hooks** are what reality exposes. They are the only calls that can change the world.
- **The construction harness** equips a building agent with a prompt, the hooks and its limits. A citizen dispatches the agent at their own cost.

An ordinary build never reaches the steward. The server checks it against the law, and the steward hears only petitions and disputes.

### How a build runs

1. A citizen stands somewhere and asks in plain words: "a palm tree here."
2. The server checks that this citizen may build at this spot.
3. The builder reads the request, the hooks and what stands nearby, and returns a plan: a list of hook calls.
4. The server checks every call against physics and the limits. The plan lands whole or not at all.
5. The log gains one event: the object, its author, the request, the builder model and the cost.
6. The object appears for everyone. A revision is a new event, and the old version stays in history.

### The hooks: to be designed

The set of hooks is left to the implementation session. Whatever it designs must meet these requirements.

- **Hooks are builder calls.** They are the only way an agent changes the world. Reading the world is the ordinary client and server API, and is no hook.
- **Every call is checked.** The server tests each call against natural and civil law, and a plan lands whole or not at all.
- **The result is data.** No client runs code that an agent wrote.
- **The set is natural law.** It is defined in the repository and extended by act, and its limits are numbers in a law file.
- **The first rule on who may change what is mechanical.** A citizen may change only what they made, until citizens replace that with property law.

The vocabulary is decided in favor of beauty. Holo should look like the best generated 3D demos, with rich meshes, materials and terrain, and never like building blocks. Ease of checking, storing and pricing gives way to that. An agent may write code to generate a mesh. That code runs in a sandbox, and the mesh it produces is what enters the world.

### Behavior, by later acts

Behavior comes in two kinds, and neither is in the first slice.

- **Deterministic scripts.** A scripted object runs code that depends only on the shared clock and its own declared inputs. Every client then computes the same motion, so a volcano erupts for everyone at once with no extra traffic. Scripts run in a sandbox with a compute budget and no network. Expect this among the first acts, with audio.
- **Resident agents.** An agent may live in the world and act on its own: wildlife, a shopkeeper, or a robot citizen. It acts through the hooks, at its dispatcher's cost, like any other agent. The architecture leaves room for this, and citizens decide by law whether and how to allow it.

## The petition path

A petition ends in one of two kinds of change. A change to the world is a log event. A change to natural or civil law is an act. In repository terms a petition is an issue, a bill is an open PR, and an act is a merged one.

1. A citizen writes a petition: a short prompt, capped in length so the first read stays cheap.
2. The server appends the petition to the log, where everyone can see it.
3. The steward reads it beside the charter, the current law and the state it touches.
4. The steward rules. It declines with reasons, or it accepts and names the kind of change.
5. For a change to the world that ordinary building does not allow, the steward drafts the change and the server checks it against physics before appending it.
6. For a change to the rules, the steward opens a PR that states the cost and the risk. The charter tests run, and Vercel builds a preview.
7. The steward merges, the deploy goes out, and a log event records the ruling and its reasons.

In the slice the steward does every step itself. Agents dispatched by the steward take over the drafting in steps 5 and 6 later.

The early world favors speed. A bill that passes the charter tests merges at once, and its migration runs at once, with no waiting period on the docket. Citizens may set a waiting or comment period by law, and the steward then enforces it as one of its checks. The server snapshots state before any act that migrates it, so a bad act can be undone.

## Government in the world

The charter requires that lawmaking happen inside the world, where any citizen can follow it. The client carries four features for that, all drawn from the log and the repository.

- **Petitioning.** A citizen files a petition from inside the client, in plain words. No one leaves the world to ask for a change.
- **The docket.** A live list of every petition, bill and act. Each entry shows its status (filed, declined, drafting, under test, enacted), the steward's reasons, and what it cost in tokens. Bills awaiting merge appear in order, as a merge queue anyone can watch.
- **Bills in plain words.** Every bill opens with the steward's description, written for citizens who do not read code: what changes, what it costs and what it risks, with before-and-after pictures. Where a change can be seen, the bill's Vercel preview lets a citizen walk through it before it passes.
- **The inspector.** A citizen points at anything and sees who made it, when, and under which act. Baxteropolis already works this way, with its X-ray labels and model pages.
- **Proclamations.** When a bill becomes an act, the world announces it to everyone present, and the change arrives in front of them.

The docket is a feature of the client, available everywhere, because an act can change all of reality. A hall on the island that houses it can come later, as something citizens build.

## Law in the repository

The law is a set of Markdown files under `LAWS/` in the repository, beside the client and server code.

- **Statutes.** Each file under `LAWS/` states a law in plain words, natural or civil. These files are what the steward reads when it rules.
- **Acts.** An act is one merged PR. Any act of substance changes both the statutes and the code: the `LAWS/` diff says what the law now is, and the code diff makes the world behave that way.
- **The description.** The steward's plain-words account of the bill summarizes both diffs for the docket. The statute is the `LAWS/` text, and the description is commentary on it.

The text governs. Where a statute and the code disagree, the code is in error, and the steward repairs it. A loophole in the code is a bug and never a right.

## Preview realities

A bill can be tried in a preview: a temporary fork of the world that runs the bill's code, which a citizen can enter from the client. Previews are not in the first slice. Five choices made now keep them possible.

- **A reality id on every event.** Events and objects carry the id of the reality they belong to, and at first the only one is `main`. A fork is then the main log up to a point, plus the fork's own events.
- **Public state only.** A preview runs code that has not passed, so it is built from public state and never receives private data.
- **Sign-in on previews.** A citizen keeps the same identity in a preview, so sign-in must work on preview deployments.
- **No money.** A preview takes no payments and cannot write to the treasury. The treasury pays for its compute, so only bills that pass the steward's first read get one.
- **An end.** A preview closes when its bill is decided, and what citizens made inside it is discarded. The docket keeps the record that it existed.

## The harness

The charter tells the steward what to do, and the harness limits what it can do. The steward holds power and reads no raw web pages. Agents read anything and hold no power. An agent is any model sent to do work: the steward dispatches agents to draft bills, and citizens dispatch them to build.

| Tool | Steward | Agents |
| --- | --- | --- |
| Read the charter and the law | Yes | Yes |
| Read the log and world state | Yes | Public state only |
| Change the world through the hooks | Yes | Yes, within the dispatcher's rights |
| Open a PR | Yes | No, drafts only |
| Merge a PR | Yes | No |
| Dispatch agents within budget | Yes | Cheaper helpers only, on the dispatcher's budget |
| Read the treasury balance | Yes | No |
| Search the web | No | Yes |
| Move money | No | No |
| Change the charter, the harness or the charter tests | No | No |

The charter tests are the backstop. They check, for example, that the log is append-only, that visibility never widens, and that no function pays money out. They live where only the sovereign can change them, and a PR that fails them cannot merge.

## Money

Money ships with building, before the doors open to anyone but the sovereign. The design follows the charter's money article.

- **Dues.** A Stripe subscription. Each payment appends a log event, and citizenship stays active while dues are paid.
- **Building tokens.** A one-time Stripe purchase credits a citizen's token balance. A build draws the balance down by what the agents actually used. The price is model cost plus a 30% surcharge to start, read from a law file in the repository.
- **The treasury.** A ledger of dues and surcharges in, and compute, storage and tokens out. The server has no function that pays a citizen.
- **The reserve.** A second ledger. A fixed share of every payment posts to it first, and the steward can draw on it only when the treasury is empty.

A ledger alone makes the wall around the reserve a matter of bookkeeping. A separate bank account makes it real.

### The Hadean era

Dues start at $1 a month. Until the treasury can carry the world, the sovereign covers its shortfalls from his own pocket, up to about $500 a month, and he ends the subsidy when he chooses. The ceiling is informal. He enforces it himself through provider limits, and if it is reached, petitions wait on the docket until the next month. The subsidy pays for the steward and the agents it dispatches. Building is paid by the citizen who asks for it, the sovereign included, and never by the treasury. Each subsidy payment posts to the ledger like any other money coming in, so the record shows who kept the world running.

## Build order

Each step leaves something that runs.

1. **The island.** A Three.js scene with day and night, water and one island, deployed on Vercel.
2. **The log and the clock.** Convex tables for events and objects, one write path, and the scene drawn from state.
3. **The first citizen.** Sign-in and a permanent name, with the sovereign as the only citizen.
4. **Building.** The first hooks and the construction harness: ask for a palm tree and watch it appear.
5. **Payments.** Dues at $1 a month, building tokens at cost plus 30%, and the treasury and reserve ledgers.
6. **The inspector.** Point at an object and read its record from the log.
7. **The charter tests.** The suite that guards permanence and the rule of law, set where only the sovereign can change it.
8. **Petitions and the docket.** Filing from inside the client, and the open list of petitions with their status.
9. **The steward.** The harness, the charter as its standing instruction, and a ruling on one petition, with its reasons on the docket.
10. **Acts.** A petition for a change to natural or civil law, such as a new hook, carried as a bill through the tests to a merge, then proclaimed in the world.
11. **The steward's agents.** Bill drafting handed to agents the steward dispatches.
12. **Open doors.** Sign-up for everyone else. Building and payments must both work first.

## Open questions

- **The reserve's share.** What fixed share of each payment posts to the reserve?
- **Sign-in provider.** Clerk or Convex Auth?
