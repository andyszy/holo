# Holo: handoff brief for Claude Code

Dec 14, 2026 · @Andy Szybalski

Build the first slice of Holo: a shared world in the browser where one citizen can sign in, ask for something to be built, pay for it, and see it appear on the record.

## Read first

Two documents govern this work. Read both in full before writing code.

- [The Steward's Charter](CHARTER.md) is the world's fixed law. Where this brief or the spec conflicts with it, the charter wins.
- [Technical spec: the first slice](SPEC.md) holds the architecture, the stack and the build order.

Holo is a virtual world that its citizens build together and hold in common. An AI steward governs it under the charter: citizens petition, the steward turns a petition into a bill, and a merged bill is an act that changes the world's law, natural or civil. Andy Szybalski is the sovereign. He holds the charter, the deployment and the choice of models.

The world starts nearly empty: light and dark, water, and one small island. Citizens build everything after that.

## Build this first

Build steps one to five of the spec's build order, in order. Each step must leave something that runs. Stop after step five and report.

| Step | Done when |
| --- | --- |
| 1. The island | A Three.js scene on Vercel shows day and night, water and one island. |
| 2. The log and the clock | Convex holds an append-only event log and one server clock, and the scene draws from that state. |
| 3. The first citizen | Andy signs in and holds a permanent name. No one else can join yet. |
| 4. Building | Andy asks in plain words for a palm tree, a building agent returns a plan as hook calls, the server checks it, and the tree persists across reloads. |
| 5. Payments | Stripe takes dues of $1 a month and sells building tokens at model cost plus 30%. A build draws down the buyer's balance, and the treasury and reserve ledgers record every payment. |

Steps six to twelve follow later: the inspector, the charter tests, petitions and the docket, the steward, acts, the steward's agents, and open sign-up. Design steps one to five so those fit without a rewrite.

## Settled

These decisions are made. Build on them, and raise a concern with Andy before departing from one.

- **Stack.** Three.js in a Next.js app, Vercel, Convex, Stripe, one GitHub repository. Andy is fluent in TypeScript, React, Next.js and Convex.
- **Models.** The steward runs on Claude Fable. Building agents run on GPT-6.3 Astra. Both hand routine work to cheaper models, such as Claude Sonnet, Claude Opus or GPT Sol, wherever they can.
- **The log is the world.** Current state is a view of an append-only log, and only server functions write to it.
- **Objects are data.** No client runs code that a citizen or an agent wrote.
- **Law lives in the repository.** Statutes are Markdown files under `LAWS/`. Where a statute and the code disagree, the text governs and the code is a bug.
- **Numbers of nature are law.** How fast a citizen moves, whether anyone can fly, and every building limit are values in a law file. The server enforces them, because a client can be modified.
- **Citizens pay for their own building.** The treasury pays only for the steward and the agents it dispatches.
- **A reality id on every event.** Only `main` exists now. The field keeps preview realities possible.
- **Speed.** A bill that passes its tests merges at once. The server snapshots state before any migration.

Baxteropolis, at `~/code/baxteropolis`, is Andy's earlier city in Swift. Read its README for his taste in detail and for its pattern of one update path with read-only snapshots. Do not port it.

## Yours to design

The spec leaves three things open on purpose. Design them, build them, and show Andy the result.

### Beauty comes first

Holo must be gorgeous. The standard is the best generated 3D work now circulating from GPT-6.3 Astra: rich meshes, real materials, wind in the grass, detail nobody asked for. How the world looks decides whether people stay.

Do not trade that away to make things easier to check, store or price. A world of plain boxes and spheres fails this brief, however sound its protocol.

### The hooks

Hooks are the calls a building agent uses to change the world. Design the set so an agent can produce work at that standard. Expect an agent to write code that generates geometry, materials and terrain. Run that code in a sandbox, and let the mesh it produces be what enters the world.

The spec lists five requirements any hook design must meet. If one of them blocks the look, such as the rule that clients run no agent code when a shader is wanted, bring it to Andy with an option. Do not quietly lower the look.

### The protocol and the schema

- **Client and server.** Movement, presence and reading the world are the ordinary API and are no hooks. The server checks movement against the law file.
- **Schema.** Events, objects, citizens, the clock and the two ledgers, with a reality id on every event.
- **The construction harness.** The prompt and tools a building agent runs with, kept in the repository as natural law.

## Rules that must hold

The charter's articles become properties of the code. Write a test for each as you build the part it guards. These tests later form the charter test suite, which only the sovereign may change.

- **The log is append-only.** No function edits or deletes an event. A takedown is a new event that hides content and states the reason.
- **One write path.** Nothing changes the world except server functions that check the change first.
- **Identity is permanent.** A citizen's id and name never change hands, and every event points to its author.
- **Visibility never widens.** An event keeps the visibility it was written with.
- **No money out.** No function pays a citizen. The treasury spends only on compute, storage and tokens.
- **The reserve is walled off.** A share of every payment posts to it first, and nothing draws on it while the treasury has funds.
- **An agent has its dispatcher's rights and no more.** A citizen's agent builds only where that citizen may.

Keep the charter, the steward's harness and these tests out of reach of anything the steward will later be able to merge.

## Bring back to Andy

Ask Andy before any step that cannot be undone, such as creating paid accounts or deploying under a public name. Do not give time estimates.

These need his answer, each with your recommendation:

1. **The hook design**, shown working with one beautiful build.
2. **Sign-in provider.** Clerk or Convex Auth.
3. **The reserve's share** of each payment.
4. **Any requirement that fights the look**, with the option you would choose.
