#!/usr/bin/env node
// Deterministic guards for the pr-bot kit.
// Code, not prompts, decides what may become a PR. Same idea as pstack's
// "encode lessons in structure": every rule that can be checked by a script is checked here.
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const CONVENTIONAL =
  /^(feat|fix|refactor|test|chore|docs|perf|lint|style|build|ci)(\([a-z0-9._/-]+\))?!?: .{3,}$/;

const C_STYLE = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts", ".go", ".rs", ".java", ".kt", ".c", ".h", ".cpp", ".cs", ".swift"]);
const HASH_STYLE = new Set([".py", ".rb"]);

export function globToRegExp(glob) {
  let out = "^";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += "[^/]";
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(out + "$");
}

export function isProtected(path, patterns) {
  const p = String(path).replace(/\\/g, "/");
  return (patterns || []).some((g) => globToRegExp(g).test(p));
}

export function slugify(text, max = 40) {
  const s = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
  return s || "task";
}

// Returns the comment text (without the marker) when the line has a comment, else null.
export function commentInLine(line, ext) {
  const style = C_STYLE.has(ext) ? "c" : HASH_STYLE.has(ext) ? "hash" : null;
  if (!style) return null;
  const trimmed = line.trim();
  if (trimmed === "") return null;
  if (style === "c" && (trimmed.startsWith("*") || trimmed.startsWith("*/"))) return trimmed;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (style === "c" && c === "/" && line[i + 1] === "/") return line.slice(i + 2);
    if (style === "c" && c === "/" && line[i + 1] === "*") return line.slice(i + 2);
    if (style === "hash" && c === "#") return line.slice(i + 1);
  }
  return null;
}

export function isAllowedComment(text, config) {
  if (/https?:\/\//i.test(text)) return true;
  const directives = (config.noCommentScan && config.noCommentScan.directives) || [];
  return directives.some((d) => text.includes(d));
}

// change = { files: [{path, added, deleted}], addedLines: [{path, lineNumber, text}], body, subject }
export function inspectChange(config, change) {
  const violations = [];
  const files = change.files || [];
  const added = files.reduce((n, f) => n + (f.added || 0), 0);
  const deleted = files.reduce((n, f) => n + (f.deleted || 0), 0);
  const total = added + deleted;

  if (files.length === 0) violations.push("empty-diff: the agent changed no files");
  for (const f of files) {
    if (isProtected(f.path, config.protectedPaths)) violations.push(`protected-path: ${f.path}`);
  }
  if (total > config.maxChangedLines) {
    violations.push(`too-large: ${total} changed lines > ${config.maxChangedLines}`);
  }

  const scan = config.noCommentScan || {};
  const exts = new Set(scan.extensions || []);
  const forbidden = config.forbiddenAddedPatterns || [];
  for (const l of change.addedLines || []) {
    const ext = (l.path.match(/\.[^./]+$/) || [""])[0];
    if (exts.has(ext)) {
      const c = commentInLine(l.text, ext);
      if (c !== null && !isAllowedComment(c, config)) {
        violations.push(`comment-without-url: ${l.path}:${l.lineNumber}: ${l.text.trim().slice(0, 80)}`);
      }
    }
    for (const pat of forbidden) {
      if (l.text.includes(pat)) {
        violations.push(`forbidden-line: ${l.path}:${l.lineNumber}: contains "${pat}"`);
      }
    }
  }

  const body = change.body || "";
  if (!body.trim()) {
    violations.push("body: missing PR body");
  } else {
    const bodyCfg = config.prBody || {};
    const lines = body.split(/\r?\n/);
    const maxLines = bodyCfg.maxLines || 40;
    if (lines.length > maxLines) violations.push(`body-too-long: ${lines.length} lines > ${maxLines}`);
    for (const h of bodyCfg.requiredHeadings || []) {
      const re = new RegExp("^##\\s+" + h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "m");
      if (!re.test(body)) violations.push(`body-missing-heading: ## ${h}`);
    }
  }

  const subject = String(change.subject || "").trim();
  if (!subject) violations.push("subject: missing commit subject");
  else if (subject.length > 72) violations.push(`subject-too-long: ${subject.length} > 72`);
  else if (!CONVENTIONAL.test(subject)) {
    violations.push(`bad-subject: "${subject}" is not a conventional commit subject`);
  }

  return { ok: violations.length === 0, total, added, deleted, violations };
}

// Added lines with their new line numbers, from `git diff --unified=0`.
export function parseUnifiedDiff(text) {
  const added = [];
  let path = null;
  let newLine = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith("+++ ")) {
      const p = raw.slice(4).trim();
      path = p === "/dev/null" ? null : p.replace(/^b\//, "");
      continue;
    }
    if (raw.startsWith("--- ")) continue;
    const m = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (m) {
      newLine = parseInt(m[1], 10);
      continue;
    }
    if (
      path === null ||
      raw.startsWith("diff ") ||
      raw.startsWith("index ") ||
      raw.startsWith("new file") ||
      raw.startsWith("deleted file") ||
      raw.startsWith("similarity") ||
      raw.startsWith("rename") ||
      raw.startsWith("old mode") ||
      raw.startsWith("new mode") ||
      raw.startsWith("Binary files")
    ) {
      continue;
    }
    if (raw.startsWith("+")) {
      added.push({ path, lineNumber: newLine, text: raw.slice(1) });
      newLine++;
    } else if (raw.startsWith("-") || raw.startsWith("\\")) {
      // deletions and "\ No newline at end of file" do not move the new line number
    } else {
      newLine++;
    }
  }
  return added;
}

export function parseNumstat(text) {
  const files = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const m = raw.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    files.push({
      path: m[3].replace(/^.*=>\s*/, "").replace(/[{}]/g, "").trim(),
      added: m[1] === "-" ? 0 : parseInt(m[1], 10),
      deleted: m[2] === "-" ? 0 : parseInt(m[2], 10),
    });
  }
  return files;
}

// The verifier's last VERDICT line decides. Earlier ones may be examples.
export function parseVerdict(text) {
  const re = /^[ \t>*-]*VERDICT:[ \t]*(PASS|NEEDS_WORK)\b/gm;
  let last = null;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) last = m[1];
  return last;
}

export function countFromToday(prs, today = new Date().toISOString().slice(0, 10)) {
  return (prs || []).filter((p) => String(p.createdAt || "").slice(0, 10) === today).length;
}

// Oldest task issue that is not active, not blocked, and has no open PR branch.
export function pickTask(issues, openBranches, labels = {}) {
  const active = labels.active || "bot:active";
  const blocked = labels.blocked || "bot:blocked";
  const prefix = labels.prefix || "bot/";
  const sorted = [...(issues || [])].sort((a, b) => a.number - b.number);
  for (const issue of sorted) {
    const names = (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
    if (names.includes(active) || names.includes(blocked)) continue;
    if ((openBranches || []).some((b) => b.startsWith(`${prefix}${issue.number}-`))) continue;
    return issue;
  }
  return null;
}

// ---------- CLI ----------

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024, ...opts });
}

function readOr(path, fallback = "") {
  return path && existsSync(path) ? readFileSync(path, "utf8") : fallback;
}

function loadConfig(path) {
  return JSON.parse(readFileSync(path || "bot.config.json", "utf8"));
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const flag = (name, def) => {
    const i = rest.indexOf("--" + name);
    return i >= 0 ? rest[i + 1] : def;
  };

  if (cmd === "slug") {
    console.log(slugify(flag("text", "")));
    return;
  }

  if (cmd === "verdict") {
    const v = parseVerdict(readOr(flag("file"), ""));
    console.log(`verdict: ${v || "none"}`);
    process.exit(v === "PASS" ? 0 : 1);
  }

  if (cmd === "check") {
    const config = loadConfig(flag("config", "bot.config.json"));
    const base = flag("base", "origin/main");
    const numstat = sh("git", ["diff", "--cached", "--numstat", "--no-renames", base]);
    const diff = sh("git", ["diff", "--cached", "--unified=0", "--no-renames", base]);
    const change = {
      files: parseNumstat(numstat),
      addedLines: parseUnifiedDiff(diff),
      body: readOr(flag("body"), ""),
      subject: readOr(flag("subject"), ""),
    };
    const result = inspectChange(config, change);
    console.log(`changed lines: ${result.total} (added ${result.added}, deleted ${result.deleted}), budget ${config.maxChangedLines}`);
    if (!result.ok) {
      console.error("GUARD FAILED:");
      for (const v of result.violations) console.error(`  - ${v}`);
      process.exit(1);
    }
    console.log("GUARD PASSED");
    return;
  }

  if (cmd === "count") {
    const config = loadConfig(flag("config", "bot.config.json"));
    const max = parseInt(flag("max", String(config.maxPrsPerDay)), 10);
    const label = flag("label", (config.branch && config.branch.labels && config.branch.labels.pr) || "bot:pr");
    const raw = sh("gh", ["pr", "list", "--state", "all", "--limit", "100", "--label", label, "--json", "number,createdAt"]);
    const n = countFromToday(JSON.parse(raw));
    console.log(`PRs opened today with label ${label}: ${n} of ${max}`);
    if (n >= max) {
      console.error("DAILY LIMIT REACHED: no new PR today.");
      process.exit(1);
    }
    return;
  }

  if (cmd === "pick") {
    const config = loadConfig(flag("config", "bot.config.json"));
    const labels = (config.branch && config.branch.labels) || {};
    const issues = JSON.parse(sh("gh", ["issue", "list", "--state", "open", "--label", labels.task || "bot:task", "--limit", "50", "--json", "number,title,body,labels,createdAt"]));
    const prs = JSON.parse(sh("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "headRefName"]));
    const issue = pickTask(issues, prs.map((p) => p.headRefName), { active: labels.active, blocked: labels.blocked, prefix: config.branch ? config.branch.prefix : "bot/" });
    if (!issue) {
      console.error("no task ready");
      process.exit(1);
    }
    console.log(JSON.stringify(issue));
    return;
  }

  console.error("usage: guard.mjs check|count|pick|verdict|slug [flags]");
  process.exit(2);
}

if (process.argv[1] && /(^|[\\/])guard\.mjs$/.test(process.argv[1])) main();
