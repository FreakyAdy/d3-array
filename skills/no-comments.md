# No comments

Lauren Tan's rule. Comments go stale, and they give a later agent an excuse for a shortcut.

- Default: delete comments. Write the code so it explains itself.
- Keep a comment only if it contains a link (`http://` or `https://`) to an external issue or spec.
- Tool directives are allowed: `eslint-disable`, `@ts-expect-error`, `noqa`, and the like.
- If you want to write a comment that justifies a workaround, fix the cause instead.
- If a comment you touch is stale or wrong, delete it. Do not reword it.

The bot also checks this with a script (`bot/guard.mjs`). A PR with a new comment that has no URL fails the guard.
