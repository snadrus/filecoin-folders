// Prints a per-requirement pass/fail table after `pnpm test:devnet`. Test titles start with requirement IDs from
// docs/requirements.md ("R-SEC-01 R-SEC-02: ..."). Expected failures (it.fails, a known bug) show as XFAIL.
import { readFileSync, writeFileSync } from "node:fs";
import type { Reporter, RunnerTestFile, RunnerTask } from "vitest";

const ID = /R-[A-Z]+-\d+[a-z]?/g;

type Row = { id: string; state: string; title: string };

function walk(task: RunnerTask, out: Row[]): void {
  if ("tasks" in task && Array.isArray(task.tasks)) {
    for (const child of task.tasks) walk(child, out);
    return;
  }
  const ids = task.name.match(ID) ?? [];
  const raw = task.result?.state ?? (task.mode === "skip" || task.mode === "todo" ? "skip" : "skip");
  const fails = (task as { fails?: boolean }).fails;
  const state = fails ? (raw === "pass" ? "XFAIL" : "XPASS?") : raw === "pass" ? "PASS" : raw === "fail" ? "FAIL" : "SKIP";
  for (const id of ids) out.push({ id, state, title: task.name.replace(/^(\s*R-[A-Z]+-\d+[a-z]?[\s,]*)+:?\s*/, "") });
}

function documented(): Map<string, string> {
  const ids = new Map<string, string>();
  try {
    const text = readFileSync(new URL("../../../docs/requirements.md", import.meta.url), "utf8");
    for (const line of text.split("\n")) {
      const match = /^\|\s*(R-[A-Z]+-\d+[a-z]?)\s*\|\s*([^|]+)\|/.exec(line);
      if (match) ids.set(match[1]!, match[2]!.trim());
    }
  } catch {
    /* no doc */
  }
  return ids;
}

export default class RequirementsReporter implements Reporter {
  onFinished(files: RunnerTestFile[] = []): void {
    const rows: Row[] = [];
    for (const file of files) walk(file, rows);
    const byId = new Map<string, Row[]>();
    for (const row of rows) byId.set(row.id, [...(byId.get(row.id) ?? []), row]);
    const doc = documented();
    const rank = (states: string[]) => (states.includes("FAIL") || states.includes("XPASS?") ? "FAIL" : states.includes("XFAIL") ? "XFAIL" : states.every((s) => s === "SKIP") ? "SKIP" : "PASS");
    const lines = ["", "Requirement  Devnet  Tests  Requirement", "-----------  ------  -----  -----------"];
    const summary: Record<string, number> = { PASS: 0, FAIL: 0, XFAIL: 0, SKIP: 0 };
    const ids = [...new Set([...doc.keys(), ...byId.keys()])].sort();
    const json: Record<string, { devnet: string; tests: number }> = {};
    for (const id of ids) {
      const list = byId.get(id);
      const state = list ? rank(list.map((r) => r.state)) : "-";
      if (list) summary[state] = (summary[state] ?? 0) + 1;
      json[id] = { devnet: state, tests: list?.length ?? 0 };
      if (!list) continue;
      lines.push(`${id.padEnd(11)}  ${state.padEnd(6)}  ${String(list.length).padStart(5)}  ${(doc.get(id) ?? list[0]!.title).slice(0, 90)}`);
    }
    const untested = ids.filter((id) => !byId.has(id));
    lines.push("", `Devnet: ${summary.PASS} pass, ${summary.FAIL} fail, ${summary.XFAIL} expected-fail (known bug), ${summary.SKIP} skipped; ${untested.length} of ${doc.size} documented requirements have no devnet test (see docs/requirements.md for their unit/e2e coverage).`);
    console.log(lines.join("\n"));
    try {
      writeFileSync(process.env.DEVNET_REPORT ?? "/tmp/provenstorage-devnet/requirements-report.json", JSON.stringify({ at: new Date().toISOString(), summary, requirements: json }, null, 2));
    } catch {
      /* best effort */
    }
  }
}
