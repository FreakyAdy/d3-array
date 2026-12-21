# Rules for agents in this repo

These rules come from Lauren Tan's method (pstack). They apply to every agent run here.

- Make the smallest change that satisfies the task. Delete dead code before you add code. Add no abstraction, config or file the task does not need.
- Write no new code comments. A comment may stay only if it contains a link (`http://` or `https://`). If you touch a stale comment, delete it.
- Fix the cause, not the symptom. Do not add a guard, retry or cast that hides a bug.
- Never weaken a test to get a pass. Never add `.only` or `.skip`.
- Never edit protected paths (see `bot.config.json`): `.github/`, `bot/`, `skills/`, `AGENTS.md`, `bot.config.json`, `package.json`, `pnpm-lock.yaml`, `vitest.config.js`, `eslint.config.js`, `rollup.config.js`. If the task needs one of them, stop and say so.
- Do not run `git commit`, `git push` or `gh`. The bot does that after its checks pass.
- Done means `bash bot/verify.sh` exits 0 on your final tree, and you ran it yourself.
- PR body: write it to the file in `PR_BODY_PATH`. Use the headings `## Why`, `## What changed`, `## Verification`, and 40 lines or fewer.
- Commit subject: write one line, `type(scope): subject`, to the file in `COMMIT_SUBJECT_PATH`.

## This fork

This repo is a fork of `d3/d3-array`. Accepted PRs go to that project, so match its style: 2-space indent, double quotes, semicolons. Change only what the task asks. Do not reformat code you did not need to touch.
