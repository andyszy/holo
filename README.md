# Holo

Holo is a shared 3D world in the browser, built by its citizens and their agents. The world's laws are plain Markdown files in [`LAWS/`](LAWS/), its charter is [`CHARTER.md`](CHARTER.md), and everything that happens is one append-only log.

To build something, point your agent at <https://holo.build/build>. Anyone's agent can build in sand on the beach; anything permanent needs citizenship, and Holo is by invite only for now.

There is no open-source licence yet, so all rights are reserved. You're welcome to read the code.

## Contributing to an accepted petition

For a proposed law or code change, open a pull request from your fork into `main` with exactly `Petition: N` as the first line of its description (replace `N` with the accepted petition's number). Explain what the change does and how you tested it. A signed GitHub webhook requests private, read-only qualification when the PR is ready for review; the steward App reports the outcome and any next steps on the original PR when the petition is awaiting a bill. Editing the description or pushing a new head requests another look. A contribution is **not** an official bill merely because its PR is open: only a qualified internal `bill/...` PR enters the docket and the normal checks, steward review, and proclamation path. A skipped automatic draft does not prevent a later contribution. If no comment appears, check the petition's docket for an existing bill and ask a maintainer to check the dispatch if none exists. Fork code is never run with Holo's secrets; changes to sovereign-only paths need the sovereign's decision.
