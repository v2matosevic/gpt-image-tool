// Where each graph sits on a project's shared canvas.
//
// ADE shows every graph of a folder on one infinite canvas, each graph as a board. A board's
// place is the canvas point of its graph's own origin (node positions stay graph-local, so moving
// a board never rewrites its graph). Places live beside the graph folders in `_canvas.json`
// (underscore names are never graph slugs), written under their own lock like every other file.
// A graph with no recorded place is laid out by the reader; nothing here invents one.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { StudioError, atomicWrite, checkSlug, graphDir, now, paths, readJson, studioRoot, withLock } from "./store.js";

export const CANVAS_SCHEMA = "gpt-image-studio/canvas@1";
const LIMIT = 1_000_000;

export interface BoardPlace { x: number; y: number; at: string; by: string }
export interface CanvasFile { schema: typeof CANVAS_SCHEMA; boards: Record<string, BoardPlace> }

export const canvasPath = (project: string) => join(studioRoot(project), "_canvas.json");

/** The recorded places. A missing file is an empty canvas; an unreadable one is refused, never overwritten. */
export async function readCanvas(project: string): Promise<CanvasFile> {
  const path = canvasPath(project);
  if (!existsSync(path)) return { schema: CANVAS_SCHEMA, boards: {} };
  let file: Partial<CanvasFile>;
  try { file = await readJson<Partial<CanvasFile>>(path); } catch (e) {
    throw new StudioError("CANVAS_UNREADABLE", `${path} is not valid JSON: ${e instanceof Error ? e.message : e}`, "Fix or remove the file; it only holds where boards sit on the canvas.");
  }
  if (file.schema !== CANVAS_SCHEMA) {
    throw new StudioError("CANVAS_SCHEMA", `${path} has schema ${String(file.schema)}, not ${CANVAS_SCHEMA}.`, "A newer gpt-image wrote it; update this one.");
  }
  return { schema: CANVAS_SCHEMA, boards: { ...(file.boards ?? {}) } };
}

function serialize(file: CanvasFile): string {
  const boards: Record<string, BoardPlace> = {};
  for (const slug of Object.keys(file.boards).sort()) {
    const b = file.boards[slug]!;
    boards[slug] = { x: b.x, y: b.y, at: b.at, by: b.by };
  }
  return JSON.stringify({ schema: CANVAS_SCHEMA, boards }, null, 2) + "\n";
}

function coordinate(v: unknown, name: string): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > LIMIT) {
    throw new StudioError("BAD_ARGS", `${name} must be a number between -${LIMIT} and ${LIMIT}.`, "gpt-image studio place <graph> --x 0 --y 1200");
  }
  return Math.round(n);
}

/**
 * Record where a graph's board sits, or forget it (`to: null`, the board is laid out by the
 * reader again). Returns the place before, so a caller can undo exactly.
 */
export async function placeBoard(project: string, slug: string, to: { x: unknown; y: unknown } | null, actor: string) {
  checkSlug(slug);
  if (!existsSync(paths(graphDir(project, slug)).graph)) {
    throw new StudioError("NO_GRAPH", `No graph "${slug}" in ${project}.`, "gpt-image studio list shows the graphs.");
  }
  const place = to ? { x: coordinate(to.x, "x"), y: coordinate(to.y, "y") } : null;
  return withLock(join(studioRoot(project), "_canvas.lock"), actor, async () => {
    const file = await readCanvas(project);
    const before = file.boards[slug];
    if (place) file.boards[slug] = { ...place, at: now(), by: actor };
    else delete file.boards[slug];
    await atomicWrite(canvasPath(project), serialize(file));
    return {
      project,
      slug,
      place,
      previous: before ? { x: before.x, y: before.y } : null,
    };
  });
}
