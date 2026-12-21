#!/usr/bin/env node
// Builds the prompts for the worker, the verifier and the planner.
// The skills are plain Markdown files in skills/, adapted from Lauren Tan's pstack.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name, def) => {
  const i = rest.indexOf("--" + name);
  return i >= 0 ? rest[i + 1] : def;
};
const skill = (name) => readFileSync(join("skills", name), "utf8").trim();
const readOr = (path, fallback = "") => (path && existsSync(path) ? readFileSync(path, "utf8").trim() : fallback);
const part = (a, b) => [a, b].filter(Boolean).join("\n\n---\n\n");

const configPath = flag("config", "bot.config.json");
const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : {};
const protectedList = (config.protectedPaths || []).join(", ");
const checkCommand = config.checkCommand || "bash bot/verify.sh";

if (cmd === "worker") {
  const task = readOr(flag("task"));
  const facts = [
    "# Run facts",
    `- Verification command: \`${checkCommand}\`. It must exit 0 before you finish.`,
    `- Change budget: at most ${config.maxChangedLines || 200} changed lines in total.`,
    `- Protected paths you must not edit: ${protectedList}`,
    "- Write the PR body to the file named by the PR_BODY_PATH environment variable. Follow the opening-a-pr format. 40 lines or fewer.",
    "- Write the commit subject (a conventional commit) to the file named by COMMIT_SUBJECT_PATH.",
    "- Do not run git commit, git push, or gh. Do not create branches.",
    "- If the task is unclear, or cannot be done within the budget, change no files. Explain why in your final message.",
    "- Your final message: what changed, how you verified it, what is left open.",
  ].join("\n");
  console.log(
    part(
      "You are the pr-bot worker. Read and follow the rules below exactly. They come from Lauren Tan's pstack.",
      [skill("worker.md"), skill("opening-a-pr.md"), skill("no-comments.md"), skill("prove-it-works.md"), skill("fix-root-causes.md"), skill("laziness-protocol.md")].join("\n\n---\n\n"),
    ) + part("", "# Task from the issue tracker\n\n" + task) + part("", facts),
  );
} else if (cmd === "verifier") {
  const task = readOr(flag("task"));
  const diff = readOr(flag("diff"));
  const checks = readOr(flag("checks"), "checks passed");
  const facts = [
    "# Run facts",
    `- The bot ran \`${checkCommand}\` on this diff and it exited 0.`,
    `- Protected paths: ${protectedList}`,
    "- This checkout is throwaway. Do not edit files. Your reply is the only result.",
    "- The last line of your reply must be exactly `VERDICT: PASS` or `VERDICT: NEEDS_WORK`.",
  ].join("\n");
  console.log(
    part(skill("verifier.md"), null) +
      part("", "# Task from the issue tracker\n\n" + task) +
      part("", "# Diff under review\n\n```diff\n" + diff + "\n```") +
      part("", "# Check output\n\n```\n" + checks + "\n```") +
      part("", facts),
  );
} else if (cmd === "planner") {
  const facts = readOr(flag("facts"));
  console.log(part(skill("planner.md"), null) + part("", "# Repo facts\n\n" + facts));
} else {
  console.error("usage: prompt.mjs worker|verifier|planner [--task file] [--diff file] [--checks file] [--facts file] [--config file]");
  process.exit(2);
}
