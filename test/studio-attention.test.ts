// What needs someone across a folder (src/studio/attention.ts) and the card previews a run
// writes with every image take (src/studio/previews.ts). Fake executors only: no provider calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { createGraph, editGraph } from "../dist/studio/api.js";
import { startRun } from "../dist/studio/runner.js";
import { graphDir, paths, readBoth } from "../dist/studio/store.js";
import { attentionText, folderAttention, graphAttention } from "../dist/studio/attention.js";
import { CARD_PREVIEW, backfillPreviews, previewName } from "../dist/studio/previews.js";
import { makeFakes } from "./fixtures/studio-fakes.mjs";

const run = promisify(execFile);
const spec = (slug: string) => ({
  name: `Board ${slug}`,
  slug,
  nodes: [
    { ref: "subject", type: "prompt", settings: { text: "a cobalt teapot" } },
    { ref: "gen", type: "generate", settings: { takes: 2 } },
  ],
  connections: [{ from: "subject", to: "gen" }],
});

test("a run writes a card preview beside every image take, and backfill makes only what is missing", async () => {
  const p = mkdtempSync(join(tmpdir(), "studio-attn-"));
  await createGraph(spec("one"), { project: p });
  await startRun(p, "one", { actor: "t", detach: false, executors: makeFakes().executors });
  const dir = graphDir(p, "one");
  const { state } = await readBoth(dir);
  const takes = state.nodes.gen!.takes;
  assert.equal(takes.length, 2);
  for (const t of takes) assert.ok(existsSync(join(paths(dir).previews, previewName(t.asset, CARD_PREVIEW))), `preview for ${t.id}`);

  // A folder from before previews: backfill makes them, and a second pass makes none.
  rmSync(paths(dir).previews, { recursive: true, force: true });
  assert.deepEqual(await backfillPreviews(p), { made: 2, had: 0, failed: 0 });
  assert.deepEqual(await backfillPreviews(p, ["one"]), { made: 0, had: 2, failed: 0 });
  assert.ok(readdirSync(paths(dir).previews).every(f => !f.includes(".tmp-")), "no half-written preview is left");
});

test("attention lists a person's open comment first, failures, and newest takes without a verdict, across graphs", async () => {
  const p = mkdtempSync(join(tmpdir(), "studio-attn-"));
  await createGraph(spec("one"), { project: p });
  await createGraph(spec("two"), { project: p });
  const quiet = await folderAttention(p);
  assert.deepEqual(quiet.totals, { waiting: 0, failed: 0, comments: 0, personComments: 0 });
  assert.match(attentionText(quiet), /Nothing needs attention/);

  await startRun(p, "one", { actor: "t", detach: false, executors: makeFakes().executors });
  const { state } = await readBoth(graphDir(p, "one"));
  const [t1, t2] = state.nodes.gen!.takes;
  await editGraph("one", [{ op: "approve", take: `gen/${t1!.id}` }], { project: p, actor: "Marko", human: true });
  await editGraph("one", [{ op: "note", on: "gen", text: "warmer light please" }], { project: p, actor: "Marko", human: true });
  await editGraph("one", [{ op: "note", on: "subject", text: "agent remark" }], { project: p, actor: "claude" });
  await startRun(p, "two", { actor: "t", detach: false, executors: makeFakes({ fail: () => { throw new Error("provider said no"); } }).executors }).catch(() => undefined);

  const r = await folderAttention(p);
  const one = r.graphs.find(g => g.slug === "one")!;
  assert.deepEqual(one.waiting, [{ node: "gen", takes: [`gen/${t2!.id}`] }], "the approved take is not waiting");
  const person = one.comments.find(c => c.person)!;
  assert.equal(person.author, "Marko");
  assert.equal(person.text, "warmer light please");
  assert.equal(one.comments.find(c => !c.person)?.author, "claude");
  const two = r.graphs.find(g => g.slug === "two")!;
  assert.equal(two.failed[0]?.node, "gen");
  assert.match(two.failed[0]!.message, /provider said no/);
  assert.deepEqual(r.totals, { waiting: 1, failed: 1, comments: 2, personComments: 1 });

  const text = attentionText(r);
  const lines = text.split("\n");
  assert.match(lines[1]!, /comment .* by Marko: "warmer light please"/, "a person's words come first");
  assert.match(lines[2]!, /two {2}failed gen/);
  assert.match(text, /no verdict gen: gen\/t\d+/);
  assert.match(attentionText(r, 1), /3 more line\(s\)/);

  // Resolved comments drop out.
  await editGraph("one", [{ op: "set", node: person.note, settings: { resolved: true } }], { project: p, actor: "claude" });
  assert.equal((await folderAttention(p)).totals.personComments, 0);

  // The CLI gives the same report.
  const cli = resolve("dist/cli.js");
  const out = await run(process.execPath, [cli, "studio", "attention", "--project", p, "--json"]);
  assert.equal(JSON.parse(out.stdout).totals.failed, 1);
});

test("an imported reference picture never waits for a verdict", () => {
  const take = (id: string) => ({ id, kind: "image", slot: 0, variant: 0, created: "2026-11-29T10:00:00Z", asset: `assets/${id}.png` });
  const graph = { name: "R", nodes: [{ id: "ref", type: "reference", settings: {} }, { id: "gen", type: "generate", settings: {} }], edges: [] } as any;
  const state = { nodes: { ref: { takes: [take("t1")], selected: [] }, gen: { takes: [take("t2")], selected: [] } } } as any;
  assert.deepEqual(graphAttention("r", graph, state).waiting, [{ node: "gen", takes: ["gen/t2"] }]);
});
