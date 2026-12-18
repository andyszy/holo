# Setting up bills and acts

This is the list of settings that `bill.yml` and `enact.yml` expect, for the repository's owner. Do it all first on the rehearsal repository with the dev App, dev Convex and a rehearsal Vercel project, then again on `holo`.

I have not checked any button or menu name below against GitHub's, Vercel's or Convex's pages as they are today. Every one in **bold** is how I expect it to read; if a page says something else, look for the nearest match.

## Who picks up accepted petitions

Convex schedules `billDrafts:wake` with the acceptance transaction (or restoration after a takedown). After commit it sends only `repository_dispatch` type `holo-bill-ready` to `andyszy/holo-sovereign`. No petition, claim or credential is in the payload. There is no drafting cron. A missed wake gets two more chances, after 5 and then 15 minutes. A full budget waits for the next UTC month.

1. After sovereign review and pending bill reviews, install the private workflow on its default branch and deploy the public Convex changes through the usual release process. Verify the existing steward office and signed bill webhooks are working. Keep the public repository free of drafting secrets.
2. Set `HOLO_CONVEX_SITE_URL` in the private worker to the deployment's `.convex.site` origin. Configure a dedicated `HOLO_DRAFT_TOKEN` in the private worker and Convex. Set `HOLO_DRAFT_DISPATCH_TOKEN` **only in Convex**, scoped to the private repository with Contents write for repository dispatch. Do not use the review App key or a deployment key. Leave dispatch unset in development.
3. Reconcile outstanding branches, PRs and missed deliveries first. Petitions 2 and 6 are already in hand and excluded. Once ready for **paid** work, run the internal mutation `billDrafts:wake` with `{}` once on the target deployment for earlier acceptances. It is also the manual recovery after exhausted wakes or restored configuration. Removing the dispatch token stops new notifications; removing the worker token also blocks claims and finishes, so let active work settle first.

The worker sends `Authorization: Bearer` with `HOLO_DRAFT_TOKEN` to `POST /api/v1/bills/claim` with `{runId, model, maxMicros}` (numeric GitHub run ID as a string, `claude-fable-5-2`, `5000000`). The response is `{claim:null}` or `{claim:{id,number,text,ruling,maxMicros}}`. Only the oldest eligible first draft can be claimed. One active claim reserves the full limit against the steward's month. `POST /api/v1/bills/finish` takes `{id,outcome,costMicros,pr?}` and returns `{ok:true}`. Report `opened`, `skipped` or `failed`, with actual micro-dollars (zero if unused, null if unknown). Identical finishes are safe to repeat. Known costs post once to the treasury books; unknown or lost work retains its worst case against the budget. After 45 minutes a lost worker stops blocking other petitions but may still settle. No claim is reissued. Finishing wakes the next eligible petition, never a refusal or follow-up.

The sovereign can monitor **Petitions → Bill handoff** in Holo's drawer. This read-only fallback shows earlier and new acceptances for natural and civil law in filing order. It reflects recorded bills, not whether a drafting job is running. Check subsequent pages even if a page has no outstanding work. Taken-down petitions and world changes do not belong here.

**No bill yet** means no bill is recorded. **Follow-up** means prior bills were refused or closed without another live bill. Neither means a retry is scheduled. Open the petition for its ruling and earlier bills. Check dispatch runs, branches, PRs (including drafts) and missed webhook deliveries before intervening. A refusal may need a revision on the same PR; a protected-path refusal needs the sovereign's decision.

Only if dispatch has stopped and no work is in flight, coordinate one fallback draft from `bill/...` in this repository against its default branch, with exactly `Petition: N` on the first line of the body, substituting the number. Confirm the webhook recorded it and the worklist entry disappeared. The steward retains the pen; the usual Checks, steward review and proclamation still apply.

### Fork contributions (separate from paid drafting)

Install the private worker's `holo-contribution-ready` dispatch workflow before deploying the public receiver. Its `intake` environment needs `HOLO_CONVEX_URL` as a variable and `HOLO_BILL_TOKEN` as a secret, but no drafting token or model key. The existing `HOLO_DRAFT_DISPATCH_TOKEN` in Convex sends the private repository a small `{repository, pr, head_sha, delivery}` hint; the worker must fetch the original PR, head and base afresh and post its qualification and any actionable refusal on that PR. The signed webhook accepts ready fork PRs only for accepted natural or civil law petitions against the configured repository's default branch; a draft is first considered when marked ready. It never writes a `bill.*` event, claims a paid draft or runs fork code with secrets. It does not retry an old PR automatically at rollout. Editing the description or updating a PR head requests a new look: the public receiver tracks a digest of the body without sending or storing its text, while the private worker re-reads the live body and deduplicates each head-and-body pair. The worker reports an existing official bill on the original PR; active or opened paid drafts prevent intake until the draft settles, while a skipped or failed draft does not. A newly queued contribution pauses paid drafting for its petition for 45 minutes, extended to 45 minutes after successful dispatch if it was delayed; other petitions keep moving, and the normal paid wake resumes when the hold expires if no bill has arrived.

Dispatch failures are retried after 5 and 15 minutes. If all attempts fail, the `githubContributions` row stays `queued` for diagnosis, with failed scheduled function logs; the original PR will not get a worker comment until a fresh delivery arrives. Reconcile the private dispatch workflow and token first, then edit the PR description to request another bounded dispatch immediately on the same head (or send a fresh delivery with the unchanged description after 25 minutes), including when GitHub accepted the dispatch but the private run failed. The private worker deduplicates its comments by PR, head and body. The sovereign still decides changes to protected paths; the private worker's explicit maintainer approval path handles those without changing public permissions.

## The names the workflows use

Two environments, each open only to the branch `main`:

| Environment | Secrets | Variables |
|---|---|---|
| `steward` | `STEWARD_APP_PRIVATE_KEY` (the App's whole `.pem` file), `ANTHROPIC_API_KEY` | `STEWARD_APP_CLIENT_ID`, `HOLO_CONVEX_URL` (production's `https://….convex.cloud` address), and `REVIEW_DRY_RUN` only when you want the review to post nothing (set it to `1`) |
| `production` | `CONVEX_DEPLOY_KEY`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | `SNAPSHOT_AGE_RECIPIENT` (your age public key, `age1…`), `HOLO_SITE_URL` (`https://holo.build`, with no slash at the end) |

The repository itself holds **no secrets at all**. A pull request's own workflows can read repository secrets, and they cannot read these environments, because only `main` may use them.

The steward App needs these repository permissions and nothing more: Checks read and write, Contents read and write, Pull requests read and write (Metadata read comes with them). It listens for two events, Pull request and Check run. Install it on two repositories: `holo`, and `holo-sovereign`, which `bill.yml` checks out with a read-only token from the same App.

## Before the workflows go live

1. In `.github/workflows/bill.yml`, replace `SOVEREIGN-SHA-PIN-ME` with the full 40-character commit of `holo-sovereign` you want the steward to run. Until then the review step fails and nothing merges.
2. Merge the pull request that brings `bill.yml`, `enact.yml` and `scripts/enact/` into `main` yourself. Nothing else can, since these files are yours alone.

## The App

3. Create the App as in the design (section 3, steps 1 to 11), with the permissions and events above.
4. On the App's page, open **Install App**, click the gear beside your account, and add `holo-sovereign` to the selected repositories, beside `holo`.

## The environments

5. In the repository, open **Settings**, then **Environments**, then **New environment**, and name it `steward`.
6. Under **Deployment branches and tags**, choose **Selected branches and tags**, click **Add deployment branch or tag rule**, and enter `main`.
7. Under **Environment secrets**, click **Add environment secret** and add `STEWARD_APP_PRIVATE_KEY`, pasting the whole `.pem` file, BEGIN and END lines included.
8. Add the environment secret `ANTHROPIC_API_KEY`. A key from its own Anthropic workspace with a monthly limit keeps the review's spending apart.
9. Under **Environment variables**, click **Add environment variable** and add `STEWARD_APP_CLIENT_ID` (the App's Client ID).
10. Add the environment variable `HOLO_CONVEX_URL`.
11. Back in **Environments**, click **New environment** and name it `production`.
12. Give it the same branch rule: **Selected branches and tags**, then `main`.
13. In the Convex dashboard, open the production deployment, then **Settings**, and generate a deploy key. If it asks which actions the key may take, allow pushing code, running internal mutations, and exporting data with stored files. I could not find which names Convex gives the export permissions; the rehearsal will show whether the key is enough.
14. Add it to `production` as the environment secret `CONVEX_DEPLOY_KEY`.
15. On vercel.com, open **Account Settings**, then **Tokens**, and create a token limited to the Holo team.
16. Add it to `production` as the environment secret `VERCEL_TOKEN`.
17. Add the environment secrets `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`. They are the two ids in the project's `.vercel/project.json`.
18. On your own machine, run `age-keygen -o ~/holo-snapshot.key`. Keep that file safe and off this repository; it is the only way to read a snapshot.
19. Add the public key it printed (the line starting `age1`) to `production` as the environment variable `SNAPSHOT_AGE_RECIPIENT`.
20. Add the environment variable `HOLO_SITE_URL` to `production`.

## The repository

21. Open **Settings**, then **Secrets and variables**, then **Actions**, and delete everything under **Repository secrets**. The list must stay empty.
22. Open **Settings**, then **Actions**, then **General**, and under **Workflow permissions** choose **Read repository contents and packages permissions**.
23. On the same page, untick **Allow GitHub Actions to create and approve pull requests**.
24. Open **Settings**, then **General**, and leave only **Allow squash merging** ticked.

## The ruleset on main

25. Open **Settings**, then **Rules**, then **Rulesets**, then **New branch ruleset**, and name it `main`.
26. Set **Enforcement status** to **Active**.
27. Under **Target branches**, add the default branch.
28. Under **Bypass list**, add **Repository admin** and set it to **For pull requests only**. Add no App.
29. Tick **Restrict deletions**.
30. Tick **Block force pushes**.
31. Tick **Require a pull request before merging**, with 0 required approvals and **Require review from Code Owners** ticked.
32. Tick **Require status checks to pass**, and tick **Require branches to be up to date before merging**.
33. Add the check `checks`, with GitHub Actions as its source.
34. Add the check `steward`, with the steward App as its source. GitHub offers the App as a source only after it has posted one check run, so this step waits for the first review in the rehearsal.
35. Save, then delete the old branch protection rule on `main`, if there is one.

## Vercel

36. In the Vercel project, open **Settings**, then **Git**, and turn off deployments from Git, or disconnect the repository. From now on only `enact.yml` deploys.
37. Every value the site needs in the browser must be a Vercel environment variable for Production whose name starts with `NEXT_PUBLIC_`. The build gets those and nothing else. Give each a plain value with no quotes, backslashes, `$` or backquotes inside; the settings job stops on any other.

## What each job can reach

- `steward` (bill.yml) holds the App key and the Anthropic key. It runs only the sovereign's program at the pinned commit, and reads the bill through GitHub's API as data.
- `settings` (enact.yml) holds the Vercel token and runs no code from this repository.
- `build` holds no secrets. It runs the site build, which runs the merged code.
- `deploy` holds the Convex deploy key, the Vercel token and the age public key, each in the one step that uses it. It runs the Convex command from the locked dependencies and uploads the prebuilt site without running it.
- `stalled` holds the Convex deploy key, and only records that the settings or the build failed.

## Restoring a snapshot

Each push to `main` leaves an artifact named `holo-<time>-<commit>` on its Enact run, kept for 14 days. Restoring one replaces everything in production with the state at that moment, so it is a last resort.

38. Download the artifact from the Enact run's page and unzip it to get the `.zip.age` file.
39. Run `age -d -i ~/holo-snapshot.key -o snap.zip holo-<time>-<commit>.zip.age`.
40. Run `npx convex import --prod --replace-all snap.zip` from the holo folder.

Where snapshots are kept is set in one place, `scripts/enact/store-snapshot.sh`, if you later want them in a private store.
