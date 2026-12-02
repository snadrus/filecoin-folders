#!/usr/bin/env node
/**
 * Diffs payment-to-usable files and fails when new chain-confirmation awaits or
 * wait-setup gates appear, unless the commit message or PR body has:
 *   latency-ack: <reason>
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const GUARD_FILE = "apps/provenstorage/LATENCY_GUARD.md";
const ACK = /^latency-ack:\s+\S+/m;
const PATTERNS = [
  { id: "waitForTransactionReceipt", re: /waitForTransactionReceipt/ },
  { id: "waitForSessionLogin", re: /waitForSessionLogin/ },
  { id: "creditHandoverConfirmed", re: /creditHandoverConfirmed/ },
  { id: "settled()", re: /\.settled\s*\(/ },
  { id: "finality === included", re: /finality\s*===\s*['"]included['"]/ },
  { id: "wait-setup", re: /wait-setup/ },
  { id: "Finishing account setup", re: /Finishing account setup/ },
  { id: "setup-wait gate", re: /data-testid="setup-wait"|data-testid=\\?"setup-wait\\?"/ },
];

function sh(cmd) {
  return execSync(cmd, { encoding: "utf8" }).trim();
}

function guardedFiles() {
  const text = readFileSync(GUARD_FILE, "utf8");
  const files = [...text.matchAll(/`((?:apps|packages)\/[^`]+)`/g)].map((m) => m[1]);
  return [...new Set(files)].filter((f) => existsSync(f));
}

function baseRef() {
  if (process.env.LATENCY_DIFF) return null; // use stdin or file
  if (process.env.GITHUB_EVENT_NAME === "pull_request" && process.env.GITHUB_BASE_SHA) return process.env.GITHUB_BASE_SHA;
  if (process.env.GITHUB_EVENT_NAME === "pull_request" && process.env.GITHUB_BASE_REF) {
    try {
      sh(`git fetch origin ${process.env.GITHUB_BASE_REF} --depth=50`);
    } catch { /* already present */ }
    return `origin/${process.env.GITHUB_BASE_REF}`;
  }
  try {
    const prev = sh("git rev-parse HEAD^");
    if (prev) return prev;
  } catch { /* first commit */ }
  return "origin/main";
}

function unifiedDiff(base, files) {
  if (process.env.LATENCY_DIFF && existsSync(process.env.LATENCY_DIFF)) return readFileSync(process.env.LATENCY_DIFF, "utf8");
  const list = files.join(" ");
  try {
    return sh(`git diff --unified=0 ${base} -- ${list}`);
  } catch (error) {
    return String(error.stdout || error.message || error);
  }
}

function addedLines(diff) {
  const hits = [];
  let file = "";
  let line = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("+++ b/")) {
      file = raw.slice(6);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      const text = raw.slice(1);
      for (const p of PATTERNS) {
        if (p.re.test(text)) hits.push({ file, line, id: p.id, text: text.trim().slice(0, 200) });
      }
      line += 1;
    } else if (!raw.startsWith("-") && !raw.startsWith("\\")) {
      line += 1;
    }
  }
  return hits;
}

function ackText() {
  const chunks = [];
  if (process.env.LATENCY_ACK) chunks.push(process.env.LATENCY_ACK);
  try { chunks.push(sh("git log -1 --pretty=%B")); } catch { /* */ }
  if (process.env.PR_BODY) chunks.push(process.env.PR_BODY);
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (eventPath && existsSync(eventPath)) {
    try {
      const ev = JSON.parse(readFileSync(eventPath, "utf8"));
      if (ev.pull_request?.body) chunks.push(ev.pull_request.body);
      if (ev.pull_request?.title) chunks.push(ev.pull_request.title);
      if (ev.head_commit?.message) chunks.push(ev.head_commit.message);
    } catch { /* */ }
  }
  return chunks.join("\n\n");
}

const files = guardedFiles();
const base = baseRef();
const diff = unifiedDiff(base, files);
const hits = addedLines(diff);
const ack = ACK.test(ackText());

const banner = "PAYMENT-TO-USABLE LATENCY";
const body = hits.length
  ? [
      `## ${banner}`,
      "",
      "New chain-confirmation awaits or blocking setup gates were added in the payment-to-usable path.",
      "The drive must open as soon as the Stripe credit is bound (no wait for inclusion, finality, or SKR login).",
      "",
      ...hits.map((h) => `- \`${h.file}:${h.line}\` **${h.id}**: \`${h.text}\``),
      "",
      "To acknowledge a deliberate change, add a line `latency-ack: <reason>` to the commit message or PR body.",
      "See `apps/provenstorage/LATENCY_GUARD.md`.",
    ].join("\n")
  : `No new confirmation awaits in the payment-to-usable files (${files.length} paths, base ${base ?? "custom diff"}).`;

if (process.env.GITHUB_STEP_SUMMARY) {
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, body + "\n", { flag: "a" });
}
for (const h of hits) {
  console.log(`::warning file=${h.file},line=${h.line}::${banner}: new ${h.id} — ${h.text}`);
}
console.log(body);

async function maybeComment(text) {
  const evPath = process.env.GITHUB_EVENT_PATH;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!evPath || !token || !existsSync(evPath)) return;
  const ev = JSON.parse(readFileSync(evPath, "utf8"));
  const pr = ev.pull_request?.number;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!pr || !repo) return;
  const [owner, name] = repo.split("/");
  const marker = "<!-- payment-to-usable-latency-guard -->";
  const res = await fetch(`https://api.github.com/repos/${owner}/${name}/issues/${pr}/comments`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "provenstorage-latency-guard" },
  });
  const comments = res.ok ? await res.json() : [];
  const existing = Array.isArray(comments) ? comments.find((c) => typeof c.body === "string" && c.body.includes(marker)) : null;
  const payload = JSON.stringify({ body: `${marker}\n${text}` });
  const url = existing
    ? `https://api.github.com/repos/${owner}/${name}/issues/comments/${existing.id}`
    : `https://api.github.com/repos/${owner}/${name}/issues/${pr}/comments`;
  await fetch(url, {
    method: existing ? "PATCH" : "POST",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "provenstorage-latency-guard", "content-type": "application/json" },
    body: payload,
  });
}

if (hits.length) {
  await maybeComment(body).catch((error) => console.warn("PR comment skipped:", error.message));
  if (!ack) {
    console.error(`\n${banner}: failing. Add 'latency-ack: <reason>' to the commit message or PR body if this is intentional.`);
    process.exit(1);
  }
  console.log("latency-ack found; warning posted, job allowed to pass.");
}
