// Small copies of take images for screens that show many at once (ADE's canvas, views,
// the viewer). A preview is a cache, never a source: missing or unreadable, a reader
// falls back to the take's own asset. Gitignored (.previews/ in every graph folder).

import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { graphDir, listGraphSlugs, paths, readBoth, toPosix } from "./store.js";

/** Long edge of the card preview the runner writes with every image take (contract: docs/STUDIO.md). */
export const CARD_PREVIEW = 512;

/** `.previews/` file name for an asset path: every run of other characters becomes "_". */
export function previewName(rel: string, size: number): string {
  return `${toPosix(rel).replace(/[^a-z0-9.-]+/gi, "_")}-${size}.png`;
}

/** The preview's path, written once and reused; null when the image cannot be read. */
export async function ensurePreview(dir: string, rel: string, size = 384): Promise<string | null> {
  const src = resolve(dir, rel);
  const out = join(paths(dir).previews, previewName(rel, size));
  if (existsSync(out)) return out;
  try {
    const { decodeRGBA, resizeRGBA } = await import("../imageops.js");
    const { encodePng } = await import("../bgremove.js");
    const img = await decodeRGBA(await readFile(src));
    const scale = Math.min(1, size / Math.max(img.width, img.height));
    const small = scale < 1 ? resizeRGBA(img, Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale))) : img;
    await mkdir(paths(dir).previews, { recursive: true });
    // Written under a temporary name first: a reader never sees half a file.
    const tmp = `${out}.tmp-${process.pid}`;
    await writeFile(tmp, encodePng(small));
    await rename(tmp, out);
    return out;
  } catch { return null; }
}

/** Card previews for every image take that lacks one, in the given graphs or all of them. */
export async function backfillPreviews(project: string, slugs?: string[]): Promise<{ made: number; had: number; failed: number }> {
  const r = { made: 0, had: 0, failed: 0 };
  for (const slug of slugs?.length ? slugs : await listGraphSlugs(project)) {
    const dir = graphDir(project, slug);
    const both = await readBoth(dir).catch(() => null);
    if (!both) continue;
    for (const ns of Object.values(both.state.nodes)) {
      for (const take of ns.takes) {
        if (take.kind !== "image") continue;
        if (existsSync(join(paths(dir).previews, previewName(take.asset, CARD_PREVIEW)))) { r.had++; continue; }
        if (await ensurePreview(dir, take.asset, CARD_PREVIEW)) r.made++; else r.failed++;
      }
    }
  }
  return r;
}
