// Board places on a folder's shared canvas (src/studio/canvas.ts): ADE shows every graph of a
// folder on one canvas and records where each board sits through `gpt-image studio place`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { createGraph, listGraphs } from "../dist/studio/api.js";
import { CANVAS_SCHEMA, canvasPath, placeBoard, readCanvas } from "../dist/studio/canvas.js";
import { listGraphSlugs } from "../dist/studio/store.js";

const run = promisify(execFile);
const graph = (project: string, slug: string) =>
  createGraph({ name: slug, slug, nodes: [{ ref: "p", type: "prompt", settings: { text: "a teapot" } }] }, { project });

test("a board's place is recorded, returned with what it replaced, listed, and forgotten on clear", async () => {
  const p = mkdtempSync(join(tmpdir(), "studio-canvas-"));
  await graph(p, "one");
  await graph(p, "two");
  assert.deepEqual((await readCanvas(p)).boards, {});

  const first = await placeBoard(p, "one", { x: 120.4, y: "-860" }, "Marko");
  assert.deepEqual(first.place, { x: 120, y: -860 });
  assert.equal(first.previous, null);
  const second = await placeBoard(p, "one", { x: 0, y: 40 }, "Marko");
  assert.deepEqual(second.previous, { x: 120, y: -860 });

  const file = JSON.parse(readFileSync(canvasPath(p), "utf8"));
  assert.equal(file.schema, CANVAS_SCHEMA);
  assert.deepEqual({ x: file.boards.one.x, y: file.boards.one.y, by: file.boards.one.by }, { x: 0, y: 40, by: "Marko" });

  const listed = await listGraphs({ project: p });
  assert.deepEqual(listed.graphs.find((g: any) => g.slug === "one")?.place, { x: 0, y: 40 });
  assert.equal(listed.graphs.find((g: any) => g.slug === "two")?.place, undefined);
  assert.ok(listed.graphs.every((g: any) => typeof g.created === "string"));

  const cleared = await placeBoard(p, "one", null, "Marko");
  assert.deepEqual(cleared.previous, { x: 0, y: 40 });
  assert.deepEqual((await readCanvas(p)).boards, {});
  // The canvas file is not a graph.
  assert.deepEqual(await listGraphSlugs(p), ["one", "two"]);
});

test("places are refused for a missing graph, a bad number, and over an unreadable canvas file", async () => {
  const p = mkdtempSync(join(tmpdir(), "studio-canvas-bad-"));
  await graph(p, "one");
  await assert.rejects(placeBoard(p, "nope", { x: 0, y: 0 }, "a"), /NO_GRAPH|No graph/);
  await assert.rejects(placeBoard(p, "one", { x: "wide", y: 0 }, "a"), /x must be a number/);
  await assert.rejects(placeBoard(p, "one", { x: 0, y: 5e6 }, "a"), /y must be a number/);
  assert.equal(existsSync(canvasPath(p)), false);

  writeFileSync(canvasPath(p), "{ torn");
  await assert.rejects(placeBoard(p, "one", { x: 0, y: 0 }, "a"), /not valid JSON/);
  assert.equal(readFileSync(canvasPath(p), "utf8"), "{ torn", "an unreadable canvas file is never overwritten");
  // Listing still works: places are optional.
  assert.equal((await listGraphs({ project: p })).graphs.length, 1);
});

test("concurrent places from several writers all land", async () => {
  const p = mkdtempSync(join(tmpdir(), "studio-canvas-race-"));
  const slugs = ["a", "b", "c", "d", "e"];
  for (const s of slugs) await graph(p, s);
  await Promise.all(slugs.map((s, i) => placeBoard(p, s, { x: i * 100, y: 0 }, `w${i}`)));
  const boards = (await readCanvas(p)).boards;
  assert.deepEqual(Object.keys(boards).sort(), slugs);
});

test("the CLI places, clears and explains a missing value", async () => {
  const p = mkdtempSync(join(tmpdir(), "studio-canvas-cli-"));
  await graph(p, "one");
  const cli = resolve("dist/cli.js");
  const placed = JSON.parse((await run(process.execPath, [cli, "studio", "place", "one", "--x", "40", "--y", "-200", "--project", p, "--json", "--actor", "Marko", "--human"])).stdout);
  assert.equal(placed.ok, true);
  assert.deepEqual(placed.place, { x: 40, y: -200 });
  const cleared = JSON.parse((await run(process.execPath, [cli, "studio", "place", "one", "--clear", "--project", p, "--json"])).stdout);
  assert.deepEqual(cleared.previous, { x: 40, y: -200 });
  await assert.rejects(run(process.execPath, [cli, "studio", "place", "one", "--x", "1", "--project", p, "--json"]), (e: any) => /--x and --y, or --clear/.test(e.stdout));
});

test("nodes nobody placed follow the wiring when it changes; pinned nodes stay", async () => {
  const { editGraph } = await import("../dist/studio/api.js");
  const { readBoth, graphDir } = await import("../dist/studio/store.js");
  const p = mkdtempSync(join(tmpdir(), "studio-relayout-"));
  // Built node by node, wired afterwards: every node starts in the first column.
  await createGraph({ name: "chain", nodes: [
    { ref: "a", type: "prompt", settings: { text: "a cup" } },
    { ref: "g", type: "generate" },
    { ref: "h", type: "generate" },
  ] }, { project: p });
  const at = async (id: string) => (await readBoth(graphDir(p, "chain"))).graph.nodes.find((n: any) => n.id === id)!.position!;
  assert.equal((await at("g")).x, 0);
  await editGraph("chain", [{ op: "move", node: "h", x: 2000, y: 900 }], { project: p, actor: "t" });
  await editGraph("chain", [{ op: "connect", from: "a", to: "g" }, { op: "connect", from: "a", to: "h" }], { project: p, actor: "t" });
  assert.ok((await at("g")).x > (await at("a")).x, "the generator moves to the column after its prompt");
  assert.deepEqual(await at("h"), { x: 2000, y: 900, pinned: true }, "a pinned node is never moved");
  // A settings edit is not a wiring change: nothing moves.
  const before = await at("g");
  await editGraph("chain", [{ op: "set", node: "g", settings: { quality: "low" } }], { project: p, actor: "t" });
  assert.deepEqual(await at("g"), before);
});

test("one new wire does not reshuffle nodes whose column stays the same", async () => {
  const { editGraph } = await import("../dist/studio/api.js");
  const { readBoth, graphDir } = await import("../dist/studio/store.js");
  const p = mkdtempSync(join(tmpdir(), "studio-relayout-stable-"));
  await createGraph({
    name: "settled",
    nodes: [
      { ref: "a", type: "prompt", settings: { text: "a cup" } },
      { ref: "b", type: "prompt", settings: { text: "a saucer" } },
      { ref: "g", type: "generate" },
      { ref: "h", type: "generate" },
    ],
    connections: [{ from: "a", to: "g" }, { from: "b", to: "h" }],
  }, { project: p });
  const all = async () => Object.fromEntries((await readBoth(graphDir(p, "settled"))).graph.nodes.map((n: any) => [n.id, n.position]));
  const before = await all();
  await editGraph("settled", [{ op: "add", id: "k", type: "gallery" }, { op: "connect", from: "g", to: "k", to_handle: "images" }], { project: p, actor: "t" });
  const after = await all();
  for (const id of ["a", "b", "g", "h"]) assert.deepEqual(after[id], before[id], `${id} stays where it was`);
  assert.ok(after.k.x > after.g.x, "the new gallery lands in the column after its input");
});
