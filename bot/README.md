# pr-bot in this fork

This fork of `d3/d3-array` uses the pr-bot kit. The kit lives on the fork's default branch, `bot-kit`. The fork's `main` stays the same as upstream `main`.

## Daily loop

1. A task is a GitHub issue in this fork labelled `bot:task` plus a kind label (`kind:test`, `kind:lint`, `kind:refactor`, `kind:bug`).
   For upstream work, the issue body must contain a link to the upstream issue, for example `https://github.com/d3/d3-array/issues/313`.
2. `pr-bot-worker.yml` runs 5 times a day on `bot-kit`. It picks one task, a free OpenCode model makes the change, `bot/guard.mjs` checks it, `bot/verify.sh` runs vitest and eslint, and the bot opens a draft PR in this fork.
3. A second free model verifies the PR and labels it `bot:ready` or `bot:needs-work`. If the first verifier model is rate-limited, the workflow tries the next free model in its list.
4. To re-run only the verifier for an existing fork PR (no new worker run):

   ```
   gh workflow run pr-bot-worker.yml -R FreakyAdy/d3-array --ref bot-kit -f pr=<fork-pr-number>
   ```

5. You read the PR. If it is good, send it upstream from your PC:

   ```
   node bot/send-upstream.mjs <fork-pr-number> --dry-run   # show title, body, files
   node bot/send-upstream.mjs <fork-pr-number>             # cherry-pick onto upstream main, push, open the upstream PR
   ```

The sender uses your `gh` login. It refuses to send unless the PR is `bot:ready`, the task links an open upstream issue, the kind is allowed, the fork PR does not touch kit files, no duplicate upstream PR exists, and the daily upstream cap (1) is not reached. It signs the commit off with your name. It finds the fork from `upstream.fork` in `bot.config.json` (or from the `origin` remote), so it works in a clone that also has an `upstream` remote.

## Limits

- `bot.config.json`: 5 fork PRs a day, 150 changed lines, protected paths.
- `upstream.allowedKinds`: only `kind:test`, `kind:lint` and small `kind:bug` tasks may go upstream.
