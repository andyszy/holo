# Holo

Holo is a shared 3D world in the browser, built by its citizens and their agents. The world's laws are plain Markdown files in [`LAWS/`](LAWS/), its charter is [`CHARTER.md`](CHARTER.md), and everything that happens is one append-only log.

To build something, point your agent at <https://holo.build/build>. Anyone's agent can build in sand on the beach; anything permanent needs citizenship, and Holo is by invite only for now.

There is no open-source licence yet, so all rights are reserved. You're welcome to read the code.

## Preview lighting locally

With `pnpm dev`, open `/?start=60,14,60,0&time=night` for midnight or use `&time=HH:MM` in 24-hour world time (for example, `12:00` or `18:15`). The lighting preview badge shows the fixed visual time. The clock pill, simulation, animations and network still follow the shared clock. Remove `time` and reload to return to normal. Missing or invalid values are ignored.

Production ignores `time` and the older `t` shortcut in the shared world. The separate `/preview` build renderer still accepts `t`.

## Repair review operations

For a structural repair without the maker's recipe, use `repair: true` and set the plan's `appendToVersion` to the surveyed draft object's `version`. Supply one `mesh.fromRecipe` containing **only the addition**, in the original mesh's local coordinates. Start with the original final material slot or use fresh slot names so face order stays intact. Reference that recipe in `object.revise`, map all resulting slots, and supply every mark to keep. New face numbers begin at the original triangle count. Holo checks the combined mesh, including the original bounds, before review. Omitting `appendToVersion` keeps the full-mesh procedure.

Repair authority stays off until both the Good Samaritan building and civil law texts are installed and Petition 14 is proclaimed. The owner-side service uses the existing steward model and monthly books, not a separate worker. An approval covers one citizen, exact checked plan, object version and act. A fresh check and normal site are still required at commit if the original draft has expired.

Out-of-office or budget waits retry without spending. A paid failure or lost call holds its reservation and never retries automatically. Before authorizing another paid attempt, inspect the case's `last` and `reservation` and the corresponding `stewardSpend` entry. Only the operator can call `repairs:retry` with `{id, last, reservation}` for that same case and attempt. A missing result must be at least ten minutes old; the original charge remains reserved until reconciled. Recovery schedules review, never approval. A new objection or appeal starts a distinct hearing and invalidates any older response.
