#!/usr/bin/env node
// Sends an accepted fork PR upstream as a clean PR.
//
// This fork keeps the bot kit files on its default branch (bot-kit). This script copies only
// the PR's commit onto the upstream base branch, so no kit file ever reaches the upstream PR.
// It uses your own `gh` login, so the bot never needs write access to the upstream repo.
//
// Usage: node bot/send-upstream.mjs <fork-pr-number> [--dry-run] [--config bot.config.json]
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const prNumber = args.find((a) => /^\d+$/.test(a));
const cfgIndex = args.indexOf("--config");
const configPath = cfgIndex >= 0 ? args[cfgIndex + 1] : "bot.config.json";

function sh(cmd, argv, opts = {}) {
  return execFileSync(cmd, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, ...opts });
}
function trySh(cmd, argv) {
  try {
    return sh(cmd, argv);
  } catch (e) {
    return null;
  }
}
function stop(msg) {
  console.error("STOP: " + msg);
  process.exit(1);
}
const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "") || "fix";

function repoFromRemote(name) {
  const url = trySh("git", ["remote", "get-url", name]);
  const match = url && url.trim().match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

function main() {
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const up = config.upstream;
  if (!prNumber || !up || !up.repo) {
    console.error("usage: node bot/send-upstream.mjs <fork-pr-number> [--dry-run] [--config bot.config.json]");
    process.exit(2);
  }

  const fork = (up.fork || config.fork || repoFromRemote("origin") || sh("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"])).trim();
  const forkOwner = fork.split("/")[0];
  const pr = JSON.parse(
    sh("gh", ["pr", "view", String(prNumber), "--repo", fork, "--json", "number,title,body,state,labels,headRefName,commits,files,url"]),
  );
  const labels = pr.labels.map((l) => l.name);

  if (pr.state !== "OPEN") stop(`fork PR #${prNumber} is ${pr.state}`);
  if (labels.includes("bot:pr") === false) stop(`fork PR #${prNumber} is not a bot PR (no bot:pr label)`);
  if (labels.includes("bot:sent")) stop(`fork PR #${prNumber} was already sent upstream (label bot:sent)`);
  if (!labels.includes("bot:ready")) stop(`fork PR #${prNumber} is not labelled bot:ready. The verifier has not passed it.`);
  if (pr.commits.length !== 1) stop(`fork PR #${prNumber} has ${pr.commits.length} commits. Expected exactly one.`);

  // The fork issue linked by "Closes #N" in the fork PR body.
  const closes = (pr.body || "").match(/Closes\s+#(\d+)/);
  if (!closes) stop(`fork PR #${prNumber} body has no "Closes #<issue>" line, so the task issue cannot be found.`);
  const task = JSON.parse(sh("gh", ["issue", "view", closes[1], "--repo", fork, "--json", "number,body,labels"]));
  const taskLabels = task.labels.map((l) => l.name);

  const allowedKinds = up.allowedKinds || [];
  if (allowedKinds.length && !allowedKinds.some((k) => taskLabels.includes(k) || labels.includes(k))) {
    stop(`no allowed kind label (${allowedKinds.join(", ")}) on task #${task.number} or fork PR #${prNumber}`);
  }

  const issueRe = new RegExp(`https://github\\.com/${up.repo.replace("/", "\\/")}/issues/(\\d+)`);
  const issueMatch = (task.body || "").match(issueRe);
  if (!issueMatch) stop(`task issue #${task.number} must link the upstream issue, e.g. https://github.com/${up.repo}/issues/313`);
  const upstreamIssue = issueMatch[1];
  const upstreamIssueState = JSON.parse(sh("gh", ["issue", "view", upstreamIssue, "--repo", up.repo, "--json", "state"])).state;
  if (upstreamIssueState !== "OPEN") stop(`upstream issue #${upstreamIssue} is ${upstreamIssueState}`);

  // Upstream title: drop the conventional prefix (d3 titles are plain, lowercase).
  const upstreamTitle = pr.title.replace(/^(feat|fix|refactor|test|chore|docs|perf|lint|style|build|ci)(\([^)]*\))?!?:\s*/i, "").trim();
  if (!upstreamTitle) stop("could not build an upstream title from the fork PR title");

  // Duplicate guard on the upstream repo.
  const upstreamOpen = JSON.parse(sh("gh", ["pr", "list", "--repo", up.repo, "--state", "open", "--limit", "100", "--json", "number,title,headRefName"]));
  const sendBranch = `fix-${upstreamIssue}-${slug(upstreamTitle)}`;
  for (const p of upstreamOpen) {
    if (p.headRefName === sendBranch) stop(`upstream already has an open PR #${p.number} from branch ${sendBranch}`);
    if (p.title.toLowerCase() === upstreamTitle.toLowerCase()) stop(`upstream already has an open PR #${p.number} with the same title: ${p.title}`);
  }

  // Daily cap on upstream PRs from this account.
  const maxPerDay = up.maxPerDay || 1;
  const today = new Date().toISOString().slice(0, 10);
  const mine = JSON.parse(sh("gh", ["pr", "list", "--repo", up.repo, "--state", "all", "--author", "@me", "--limit", "100", "--json", "createdAt"]));
  const todayCount = mine.filter((p) => String(p.createdAt).slice(0, 10) === today).length;
  if (todayCount >= maxPerDay) stop(`upstream PR limit reached: ${todayCount} opened today, the cap is ${maxPerDay}`);

  // Clean PR body: drop the fork's "Closes #N" lines, then link the upstream issue.
  const bodyLines = String(pr.body || "")
    .split(/\r?\n/)
    .filter((line) => !/^\s*Closes\s+#\d+\s*$/i.test(line));
  const upstreamBody = bodyLines.join("\n").trim() + `\n\nFixes #${upstreamIssue}\n`;

  // Fetch the upstream base and the fork branch.
  sh("git", ["fetch", "--no-tags", `https://github.com/${up.repo}.git`, `${up.base}:refs/remotes/pr-bot-upstream/${up.base}`]);
  sh("git", ["fetch", "--no-tags", "origin", pr.headRefName]);

  const files = pr.files.map((f) => f.path);
  const kitFiles = files.filter(
    (f) => f === "AGENTS.md" || f === "bot.config.json" || f.startsWith("bot/") || f.startsWith("skills/") || f.startsWith(".github/workflows/pr-bot-"),
  );
  if (kitFiles.length) stop(`fork PR touches kit files that must not go upstream: ${kitFiles.join(", ")}`);

  console.log(`fork PR:      ${pr.url}`);
  console.log(`upstream:     ${up.repo} (base ${up.base}), issue #${upstreamIssue}`);
  console.log(`title:        ${upstreamTitle}`);
  console.log(`branch:       ${sendBranch}`);
  console.log(`files:        ${files.join(", ")}`);
  console.log(`body:\n${upstreamBody.split("\n").map((l) => "  " + l).join("\n")}`);

  if (dryRun) {
    console.log("dry run: nothing pushed, no PR created.");
    return;
  }

  if (sh("git", ["status", "--porcelain"]).trim()) stop("working tree is not clean. Commit or stash your changes first.");
  const previousBranch = sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]).trim();

  sh("git", ["checkout", "-B", sendBranch, `refs/remotes/pr-bot-upstream/${up.base}`]);
  sh("git", ["cherry-pick", pr.commits[0].oid]);

  const cleanFiles = sh("git", ["diff", "--name-only", `refs/remotes/pr-bot-upstream/${up.base}...HEAD`])
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  if (!cleanFiles.length) stop("the cherry-picked diff against upstream is empty");
  const leaked = cleanFiles.filter(
    (f) => f === "AGENTS.md" || f === "bot.config.json" || f.startsWith("bot/") || f.startsWith("skills/") || f.startsWith(".github/workflows/pr-bot-"),
  );
  if (leaked.length) stop(`the clean diff still contains kit files: ${leaked.join(", ")}`);

  // Author = you, with a sign-off trailer for DCO-style projects.
  const originalBody = sh("git", ["log", "-1", "--format=%b"]).trim();
  const msgArgs = ["commit", "--amend", "--reset-author", "--signoff", "-m", upstreamTitle];
  if (originalBody) msgArgs.push("-m", originalBody);
  sh("git", msgArgs);

  sh("git", ["push", "origin", `HEAD:refs/heads/${sendBranch}`]);

  const dir = mkdtempSync(join(tmpdir(), "pr-bot-"));
  let url;
  try {
    const bodyFile = join(dir, "body.md");
    writeFileSync(bodyFile, upstreamBody);
    url = sh("gh", ["pr", "create", "--repo", up.repo, "--base", up.base, "--head", `${forkOwner}:${sendBranch}`, "--title", upstreamTitle, "--body-file", bodyFile]).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  trySh("git", ["checkout", previousBranch]);
  trySh("gh", ["label", "create", "bot:sent", "--repo", fork, "--force"]);
  sh("gh", ["pr", "edit", String(prNumber), "--repo", fork, "--add-label", "bot:sent", "--remove-label", "bot:ready"]);
  sh("gh", ["pr", "comment", String(prNumber), "--repo", fork, "--body", `Sent upstream: ${url}`]);
  console.log(`upstream PR: ${url}`);
}

try {
  main();
} catch (e) {
  const detail = (e && e.stderr && String(e.stderr).trim()) || (e && e.message) || String(e);
  stop(detail);
}
