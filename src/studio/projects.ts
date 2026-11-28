// Every folder that holds Studio graphs, across projects. An agent can make a graph in any folder
// (on 2026-11-28 an Athena agent drew a YouTube test's art into B:\Coding\AI Testing\GENERAL\fallen-city),
// and a viewer that only knows its open workspaces cannot find it. So each graph write appends the
// project to one user-level file, and `listProjects` folds that file, plus the projects named in the
// user spend ledger (which predates this file), into folders that still have graphs.
//
// Append-only JSON lines: no lock, no read-modify-write, so two processes never lose each other's
// entry. A line that does not parse is skipped: this is a convenience index, not a record anyone audits.

import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { readUserLedger } from "./budget.js";
import { listGraphSlugs } from "./store.js";

const indexHome = () => join(process.env.GPT_IMAGE_SECRETS_HOME || homedir(), ".gptimage");
export const projectIndexPath = () => join(indexHome(), "studio-projects.jsonl");

const key = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
// One line per project per process per minute is plenty: a run writes state many times.
const recent = new Map<string, number>();

/** Record that `project` holds graphs. Never throws: losing an index line must not fail a write. */
export async function noteProject(project: string): Promise<void> {
  const k = key(project);
  const at = Date.now();
  if (at - (recent.get(k) ?? 0) < 60_000) return;
  recent.set(k, at);
  try {
    await mkdir(indexHome(), { recursive: true });
    await appendFile(projectIndexPath(), JSON.stringify({ project: resolve(project), at: new Date(at).toISOString() }) + "\n");
  } catch { /* convenience only */ }
}

/** The project of a graph folder (<project>/.gptimage/studio/<slug>). */
export const projectOfGraphDir = (dir: string) => dirname(dirname(dirname(resolve(dir))));

export interface ProjectSummary { project: string; name: string; graphs: number; touched: string | null }

/** Folders with at least one graph, most recently touched first. */
export async function listProjects(): Promise<{ projects: ProjectSummary[]; index: string }> {
  const seen = new Map<string, { project: string; touched: string | null }>();
  const add = (project: unknown, at: unknown) => {
    if (typeof project !== "string" || !project) return;
    const k = key(project);
    const touched = typeof at === "string" ? at : null;
    const prev = seen.get(k);
    if (!prev) seen.set(k, { project: resolve(project), touched });
    else if (touched && (!prev.touched || touched > prev.touched)) prev.touched = touched;
  };
  try {
    for (const line of (await readFile(projectIndexPath(), "utf8")).split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { const e = JSON.parse(line); add(e.project, e.at); } catch { /* skipped */ }
    }
  } catch { /* no index yet */ }
  try {
    for (const e of (await readUserLedger()) as unknown as Array<Record<string, unknown>>) add(e.project, e.ts);
  } catch { /* an unreadable ledger is reported by the budget commands, not here */ }

  const projects: ProjectSummary[] = [];
  for (const { project, touched } of seen.values()) {
    if (!existsSync(project)) continue;
    const graphs = (await listGraphSlugs(project).catch(() => [])).length;
    if (graphs) projects.push({ project, name: basename(project), graphs, touched });
  }
  projects.sort((a, b) => (b.touched ?? "").localeCompare(a.touched ?? ""));
  return { projects, index: projectIndexPath() };
}
