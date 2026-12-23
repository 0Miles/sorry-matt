# get-to-work: the finish

This file is the finish after the pipeline stops: read it in full when a tick `judge` points here. tick hands out the
order of the three line-level gates and the commands of the base sync and the full verification; this file holds only
what you judge or write.

## `integrate: ticket-pr`

Under `ticket-pr` (#200) every ticket is its own delivery: there is no integration branch and no aggregate PR. The
three line-level gates below (simplify pass, base sync, full verification), `review-guide.mjs` and the aggregate PR are
all left out — the base is synced into each PR before its merge (`pr-merge`'s push phase), duplication across tickets
is left to a later run, and the full verification is each PR head's CI before its merge. tick's finish gate checks
#196's `delivered`: a merge SHA, or a record that the PR is left for a person, and a PR recorded for every delivered
ticket.

- **Reconciliation table**: the `wrap-up`'s `meta.tickets` has one row per ticket (each member of a bundle its own
  row, `lead` naming the lead and carrying the lead's one PR): the PR link, the stack it is in (bottom first), the
  merge state (`merged`, `in-queue`, `left-for-human`, `waiting-upstream`, `not-merged`), the merge SHA and the PR
  head's CI result. Write it into the final output's reconciliation table as it is.
- **PRs left for a person**: each of `meta.humanWork` goes on the human-work list with `merge-gate.mjs`'s decision and
  reason; one stack's in its merge order (the bottom first), with `gh stack merge <PR> --yes --squash`.
- **PRs left for a person after an amended acceptance** (#243): a ticket whose acceptance an on-behalf ruling amended
  is listed again in the `wrap-up`'s `meta.amended`: the PR, the ruling files (`rulings`), the acceptance before and
  after each amendment (`amendments`: the `before` / `after` files and `removed` / `added`), the reviewed head (the
  one CI was green on when the PR was made ready), and two commands: `check` (`integrate.mjs pr-merge --authorized`,
  the merge gate) and `record` (`pr-merge --merged`). They are on `meta.humanWork` and the human-work list as well;
  the finish does not merge them, and `have-it-all-done`'s handoff asks once (its step 4). A PR in a stack is not
  listed: `gh stack merge` binds no head, so it stays left for a person. For each PR the user authorizes at the handoff:
  1. Run `check`. Every gate runs, none skipped for the authorization: the latest review is a pass; the PR is still
     open and its head is the reviewed head; it is in no stack; ci.mjs reads green on that head; `merge-gate.mjs`
     decides `merge` or `queue`. With `send.status` `host`, send the `gh pr merge <PR> --match-head-commit <head>` it
     gives with your own tool under the user's permission settings (never `--admin`, never auto-merge); it is a
     prompting call, back to back at the end. With `human`, send nothing: `failed` names the gates that did not pass,
     and the PR stays on the human-work list with them.
  2. Once sent, run `record`: it records the merge SHA, clears the left-for-human record and removes the local
     worktree and branch. While the PR is still in the merge queue (`record` refuses with 3), the human-work list says
     it is in the queue, with the PR URL. When the ticket is still open after the merge (the base is not the default
     branch), close it per "Closing tickets" below, with a comment pointing at the PR.
  3. Record the command sent and whether it went through in ledger field 5: it counts within this run's merge
     authorization (`ASKING.md` section 5).

  One not authorized, not answered, or failing `check` stays left-for-human, on the human-work list.
- **Polish pass**: only a PR left for a person gets tick's `pr-polish` judge: per `ASKING.md` section 6, call the
  Skill tool with `no-bullshit` on the PR body (its `Closes` lines kept) and write it back with
  `gh pr edit <PR> --body-file <file>`. The PRs this run merged itself are not polished.
- **The version number** (#228): when the repo's rule files ask for a version bump with every delivery (a plugin
  manifest's `version`, say), ticket PRs leave the version alone — parallel PRs would conflict on that one line. At
  the finish, when any ticket this run merged or left for a person changed a file that version covers, open one PR
  from the latest base with your own tools that only bumps the version (subject without a ticket ID, body listing
  the tickets it covers), send its merge under the merge authorization (without it, leave it for a person, on the
  human-work list), and put it in the delivery report. A repo with no such rule gets none.
- No ticket is still at `awaiting-merge` at the finish: tick waits on the fallback wake-up until the merge queue has
  merged. A PR closed without a merge is not waited on (#220): tick issues a `pr-closed` judge; record `reopen` (run
  `gh pr reopen <PR>` with your own tool under the user's permission settings; the merge comes back to you as its
  `pr-send` prompting call) or `stuck`. When a waiting stage cannot read the same condition for 3 wake-ups in a row (a
  missing ref, a tip out of step, a failed CI query, a queued ticket with no PR or branch), tick issues an `unreadable` judge; record `wait` or `stuck`. Each trigger and its outcome is kept
  in the state's `judgeLog`.

Every line first passes the **three line-level gates**, in a fixed order:

1. **Simplify pass**: one quality pass over the whole line's changes — reuse, simplification, efficiency, level of
   abstraction. Duplication across tickets only shows after integration, so it runs once here. You do not call
   `simplify` yourself, and the line's diff stays out of your context: tick hands out a foreground spawn
   (`general-purpose`, its `description` `simplify <integration branch>` per the header of `brief.mjs`) whose spawn
   file tick has written. Send it as given and take only the two lines it returns. The simplify agent first judges
   from the line's whole change whether a simplify pass is needed:
   - Only documentation, only deletions, only configuration or data files, or no new logic: it **skips the simplify
     pass** and does not call `simplify`.
   - New or rewritten logic that may hold a duplicate implementation, a reusable function, or a branch or a layer of
     indirection that can go: it simplifies.
   - When unsure, it simplifies. There is no line-count threshold: what changed counts, not how much.

   To simplify, it calls the Skill tool with `simplify` in the integration worktree. The applied fixes go into **one
   separate commit** (subject `refactor: simplify <integration branch>`, no ticket ID; the body lists the fixes applied,
   and each rejected fix with one line on why); with nothing to apply, no commit. It reports one of three outcomes with
   a one-line reason, which you record with `--outcome` and `--value`: `applied` (a commit), `none` (simplified, no fix
   to apply), `skipped` (judged unneeded, `simplify` not called). tick lists the `skipped` lines at the closing
   `wrap-up`: their reasons go into the self-answer log, the lines into the closing summary. Under the run profile's
   `simplify: false` the step is left out and no agent is sent.
2. **Sync the base**: merge the latest base tip into the integration branch; a green only counts on the latest base. A
   conflict goes to a merge agent under the criterion of [`SKILL.md`](SKILL.md) section 2, "Merge conflicts": one side
   is this line (each ticket's text and commit messages), the other the base
   (`git log --format=%B <merge-base>..<the synced base ref>`), the goal being the line's intent on the latest base; its
   `description` targets the integration branch, per the header of `brief.mjs`. When the merge agent cannot resolve
   it safely, the line is **unsynced**: the deliverable and the human-work list name the conflicted files and the base
   SHA tried, and the delivery is always left for a human to merge.
3. **Full verification**: only the result for the integration branch's latest SHA counts — another ticket's
   integration, a conflict resolution, a red-light fix, the simplify pass and the base sync all make an earlier green
   expire. Red goes to [`RED-LIGHT.md`](RED-LIGHT.md). The report gives the SHA verified, the source (CI, or local and
   why; for local also the `source` of the `verify.mjs` output) and the synced base SHA; an unsynced line is verified
   on its unsynced tree all the same. A line CI does not cover, or one without `origin`, has its full suite verified
   locally only here, once: the review runs only the affected scope, and nothing is verified after an integration.
   When it is red, tick verifies the line's integration SHAs locally one by one from the oldest; the first red one is
   the earliest red SHA, and the red-light handling is handed out with it.

Then deliver each line by mode:

- **GitHub**: open the **aggregate PR** "line integration branch → base branch", its body built around a **per-ticket
  guide**. First run `scripts/review-guide.mjs sorry-matt/runs/<run>/guide/<line-slug>.plan.json` in the integration
  worktree (the plan's fields are in the script's header: `base` is `origin/<base branch>`, `web` comes from
  `gh repo view --json url --jq .url`, `tickets` are the tickets of this line the state shows as integrated, gaps
  included, with their merge SHAs, ticket branch, title, the frozen frontier's `blockedBy` and the status-record link).
  On exit 3, check the merge SHAs and branch names in the state against `missing` and `warnings`, fix the plan and run
  again; when one still cannot be found, write "commit range not found" in that ticket's section, never a guessed
  range. Write the body from the output, in this fixed order:
  1. **Review-size note**: when `size.over` is true, the first paragraph states the line count and the threshold and
     suggests reviewing ticket by ticket along the guide's commit ranges.
  2. **Per-ticket guide**: one section per delivered ticket, in the `order` of `tickets`. Each has: a heading (order,
     ticket number and title); each merge's `compare` link with its commit count and `stat`, a red-light fix's `-ci`
     merge listed apart; what changed — gathered by running `git log --format=%B <range>` once per `range`, never by
     searching commits for the ticket number (another ticket's commit body mentioning it would be swept in); the
     status-record link; for a `resolved` merge, its `remergeDiff` command and a note that it can only be seen locally
     (git 2.36 or later); the send-back count; the **unverified (test timeout)** tests (#242: the `untested` of
     `node scripts/run-test.mjs summary --record <run dir>/tick/tests/<ticket>.jsonl`, left out when there are none);
     and `Closes #N` at the end.
     A bundle (#205, the state's `members`) is one section: its title lists every ticket of it, the lead first, then
     each ticket's title and its criteria, and the section ends with one `Closes #N` line per ticket.
  3. **Line-level commits**: each of `lineCommits` with its link and purpose, a conflict resolution with its
     `remergeDiff` command.
  4. **Gaps**: stuck and awaiting-ruling tickets, without `Closes`; one with a merge on the line gets its commit range.

  Polish the aggregate PR body per `ASKING.md` section 6; after polishing, the size note is still first and every
  commit link and every `Closes #N` line are still there.
- **Local Markdown**: keep the line's integration branch for human review and merge; record the branch name and tip
  SHA, then remove the integration worktree. Ticket status stays on that branch with the implementation; no PR or close
  is simulated.

Once the lines are delivered, call the Skill tool with `clean-it-up` and, by its evidence rules, clear the ticket
worktrees and merged local branches this run made. **Deliverables awaiting human review are out of scope**: Local
Markdown's line integration branches and aggregate PR source branches not yet merged are always kept. Remote branches
still need the user's explicit authority in this run; do not open a question for it.

**Merge**: on GitHub, once the aggregate PR's CI is green, whether `gh pr merge` is sent is decided by `ASKING.md`
section 5, "Actions that need authority"; an unsynced line or one that failed verification is never sent and is left
for a human to merge. Before sending, run `scripts/merge-gate.mjs --repo <owner>/<repo> --base <base branch>`:
`decision` `merge` or `queue` sends the same `gh pr merge <PR>` (`queue` with no merge strategy and no `--admin`);
`human` sends nothing and goes on the human-work list with its `reason` and `requiredChecks` or the failed query. It is
a prompting call, sent after the cleanup. Afterwards report it merged, or still in the queue with the PR URL; an
aggregate PR still in the queue is handled as "left for a human to merge" for closing tickets.

**Closing tickets** comes after `gh pr merge` is sent. GitHub resolves `Closes` only for a PR into the repo's default
branch, found with `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`:

- The aggregate PR merged: confirm every delivered ticket is closed, every member of a bundle included. When the base is not the default branch, or a
  ticket is still open after the merge, the host closes each by the tracker contract's Close, with a comment pointing
  to the aggregate PR.
- The aggregate PR left for a human, and the base is not the default branch: the human-work list gives the commands to
  close the tickets after the merge.

**Observations** (#261, under either integration mode): the review's `observations` and `pre-existing` items stay in
the review block of each ticket's status record, their source of truth; this run files no ticket for them and does not
go on to fix them. When the `wrap-up` has `meta.observations`, the final output has an "Observations" section: one line
per ticket — the ticket, its observation and pre-existing counts, how many reviews brought them, and its status record
(`record`). Then attach the **evaluation prompt** below, with `<list>` replaced by those lines. It is a suggestion for
the user: the finish ends as usual, without waiting for an answer, and never runs it itself.

```text
Evaluate every item in the `observations` and `pre-existing` parts of the review blocks in the status records of the
tickets below, and decide which ones deserve a ticket.
<list>

1. Read the code each item points to on the current default branch and confirm it is still there; mark the ones that
   are gone "resolved".
2. File a ticket only for an item that is still there and falls in one of three classes: wrong behavior a user can see,
   data loss or leakage, or a security problem.
3. Merge an item that shows up in several tickets or reviews into one; a problem that predates the change
   (pre-existing) counts once for the same thing.
4. List items about the process records themselves (status record format, screenshots, evidence paths) separately for
   me: they belong to the tool that produced the records.
5. List test gaps, architecture and tech debt, docs and copy in the report, for whenever that area is next changed.
6. Before filing, show me the tickets you would file: for each, a one-sentence scope, its source (the ticket and
   review round) and why.
```

**Final output**: each line's aggregate PR or integration branch, the synced base SHA (or that it is unsynced), the full
verification's SHA and source, the **reconciliation table** covering every initial ticket (`state.mjs show`, with each
ticket's send-back count, each row pointing to its status record; each member of a bundle has its own row, with the
lead's end state, merge SHA and status record, and says which bundle it is in), **this run's metrics and budget** (the state's
`usage`, with `stop` after a stop) with the **spawn breakdown**, the authorization outcomes (ledger field 5), the
**lines that skipped the simplify pass** (the `wrap-up`'s `meta.simplifySkipped`, each with its reason; left out when
there are none), the **unverified (test timeout) tests** (the `wrap-up`'s `meta.untested`: per ticket, the test
commands whose latest run timed out and has no result; left out when there are none), the **observations** (the
`wrap-up`'s `meta.observations`, with the evaluation prompt as "Observations" above has it; left out when there are
none), and the list of raw tickets
filed during the run, asking the user to run `/triage`. The spawn breakdown is `byType` and
`byTicket` of `scripts/spawns.mjs <counters file>`, attached as they are; the counters file sits beside the ledger under
its name (`<the ledger's name without .md>.counters.json`), and a continuation run uses the original ledger's, whose
numbers are that whole ledger's: say so. With no counters file,
or a non-zero exit, say this run has no spawn breakdown and why, never an estimate. Each ticket of the run has one row
in the cross-run **retro record** (#156), which tick writes before the `wrap-up` by running `scripts/retro.mjs record`; you
do not run it. Claude Code clears old transcripts from time to time, and fetched later the token counts may be gone. When
the `wrap-up` has `meta.retro`, one line of the closing summary says so: an `exit` other than 0 means there is no retro
record, and why (read `log`); `gaps` are the reasons some token counts are null. Without `meta.retro`, say nothing. The report (`retro.mjs report`) is run by a person
later, not here. Standalone, after the output change
the ledger's first line to `<!-- sorry-matt:run ended -->`; when composed by `have-it-all-done`, leave it for its
hand-off.

Done when: the simplify fixes and the base sync are each their own commit; every aggregate PR body has a per-ticket
guide written from the `review-guide.mjs` output, with the size note first when `size.over` is true; every unsynced line
names its conflicted files and the base SHA tried and is left for a human to merge; every line has exactly one
deliverable for a human to merge, or its merge was sent per the `merge-gate.mjs` decision and reported; the delivered
tickets of every merged aggregate PR are closed, and where the keyword does not apply the human-work list has the
closing commands; with `meta.observations` the final output lists each ticket with observations and its status record,
with the evaluation prompt, and no ticket was filed for them; with `meta.retro` the closing summary says why; the output lists the reconciliation table, the authorization outcomes and the metrics (with the spawn
breakdown or why there is none), and the lines that skipped the simplify pass, with their reasons in the self-answer
log; standalone, the ledger's first line is the ended marker.
