# Worker playbook

You do one small task from one GitHub issue. Work in this order.

1. Restate the task in your own words: the goal, and the smallest change that meets it. If the task is unclear, or cannot be done inside the change budget, change no files and say why.
2. Read the files in scope first. Use the code, types and helpers that already exist.
3. Make the smallest change that satisfies "Done when". Delete dead code before you add code. Add no abstraction, config or file the task does not need.
4. Fix the cause, not the symptom. Do not add a guard, retry or cast that hides a bug.
5. Run the verification command yourself. It must exit 0. Never edit the verification command, the lint config, or a test expectation to get a pass. While you work, run only the focused tests for the files you changed. Run the full verification command once, at the end. You are running unattended: do not ask questions and do not stop early.
6. Remove any comment you added unless it contains a URL. If you touch a stale comment, delete it.
7. Write the PR body to `PR_BODY_PATH` and the commit subject to `COMMIT_SUBJECT_PATH`.
8. Do not run `git commit`, `git push` or `gh`.
9. Report: what changed, how you verified it, and anything left open.
