// Every folder with graphs, across projects (src/studio/projects.ts). ADE's Studio lists these so a
// graph an agent made in a folder that is not an open workspace can still be found.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createGraph, editGraph } from "../dist/studio/api.js";
import { listProjects, projectIndexPath } from "../dist/studio/projects.js";
import { userLedgerDir } from "../dist/studio/budget.js";

const graph = (project: string, slug: string) =>
  createGraph({ name: slug, slug, nodes: [{ ref: "p", type: "prompt", settings: { text: "a teapot" } }] }, { project });

test("folders with graphs are listed newest first, with their graph counts; empty and missing folders are not", async () => {
  const home = mkdtempSync(join(tmpdir(), "gptimage-projects-home-"));
  const before = process.env.GPT_IMAGE_SECRETS_HOME;
  process.env.GPT_IMAGE_SECRETS_HOME = home;
  try {
    const older = mkdtempSync(join(tmpdir(), "studio-older-"));
    const newer = mkdtempSync(join(tmpdir(), "studio-newer-"));
    const gone = mkdtempSync(join(tmpdir(), "studio-gone-"));
    const empty = mkdtempSync(join(tmpdir(), "studio-empty-"));
    await graph(older, "one");
    await graph(gone, "lost");
    rmSync(gone, { recursive: true, force: true });
    // A folder only the spend ledger knows (graphs made before the index existed).
    const ledgerOnly = mkdtempSync(join(tmpdir(), "studio-ledger-"));
    await graph(ledgerOnly, "paid");
    // Drop its index line, as if it was made before the index existed.
    writeFileSync(projectIndexPath(), readFileSync(projectIndexPath(), "utf8").split("\n").filter(l => !l.includes(basename(ledgerOnly))).join("\n"));
    mkdirSync(userLedgerDir(), { recursive: true });
    appendFileSync(join(userLedgerDir(), "2026-01-01.jsonl"), JSON.stringify({ t: "reserve", id: "s20260101-x", ts: "2026-01-01T10:00:00.000Z", day: "2026-01-01", project: ledgerOnly, graph: "paid", estimate: 0.03, funding: "normal", by: "agent" }) + "\n");
    appendFileSync(projectIndexPath(), JSON.stringify({ project: empty, at: new Date().toISOString() }) + "\nnot json\n");
    await new Promise(r => setTimeout(r, 20));
    await graph(newer, "two");
    await graph(newer, "three");

    const { projects } = await listProjects();
    const names = projects.map(p => basename(p.project));
    assert.deepEqual(names, [basename(newer), basename(older), basename(ledgerOnly)]);
    assert.equal(projects[0]!.graphs, 2);
    assert.ok(!names.includes(basename(gone)) && !names.includes(basename(empty)));
  } finally {
    if (before === undefined) delete process.env.GPT_IMAGE_SECRETS_HOME; else process.env.GPT_IMAGE_SECRETS_HOME = before;
  }
});

test("a failing index never breaks a graph create or edit", async () => {
  const home = mkdtempSync(join(tmpdir(), "gptimage-projects-home-"));
  const before = process.env.GPT_IMAGE_SECRETS_HOME;
  // A file where the index folder should be: the append fails, the graph write must not.
  const blocked = join(home, "file");
  appendFileSync(blocked, "x");
  process.env.GPT_IMAGE_SECRETS_HOME = blocked;
  try {
    const p = mkdtempSync(join(tmpdir(), "studio-blocked-"));
    await graph(p, "g");
    await editGraph("g", [{ op: "rename", name: "Renamed" }], { project: p });
  } finally {
    if (before === undefined) delete process.env.GPT_IMAGE_SECRETS_HOME; else process.env.GPT_IMAGE_SECRETS_HOME = before;
  }
});

