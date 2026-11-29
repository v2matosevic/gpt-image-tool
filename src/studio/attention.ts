// What needs someone across every graph of a folder, in one call: images nobody has
// judged, nodes whose last attempt failed, and comments nobody has marked addressed.
// Read-only. ADE shows one canvas per folder, so an agent should see the folder too.

import { graphDir, listGraphSlugs, readBoth } from "./store.js";
import type { GraphFile, StateFile } from "./types.js";
import { tool } from "./say.js";

export interface AttentionGraph {
  slug: string;
  name: string;
  /** Per image node: the newest take of each slot and variant, when nobody has approved or rejected it. */
  waiting: Array<{ node: string; takes: string[] }>;
  failed: Array<{ node: string; message: string; fix?: string; at: string }>;
  /** Note nodes not marked resolved. `person` is true when a person wrote it (ADE, CLI --human). */
  comments: Array<{ note: string; on?: string; author?: string; person: boolean; text: string }>;
}

export interface AttentionReport {
  project: string;
  graphs: AttentionGraph[];
  totals: { waiting: number; failed: number; comments: number; personComments: number };
}

/** Node types whose images wait for a verdict (ADE's review queue uses the same list). */
export const JUDGED_TYPES = new Set(["generate", "edit", "process", "finish"]);

export function graphAttention(slug: string, graph: GraphFile, state: StateFile): AttentionGraph {
  const g: AttentionGraph = { slug, name: graph.name ?? slug, waiting: [], failed: [], comments: [] };
  for (const node of graph.nodes) {
    const ns = state.nodes[node.id];
    if (node.type === "note") {
      const s = node.settings;
      if (s.resolved === true) continue;
      g.comments.push({ note: node.id, on: typeof s.on === "string" ? s.on : undefined, author: typeof s.author === "string" ? s.author : undefined, person: s.human === true, text: String(s.text ?? "") });
      continue;
    }
    if (!ns) continue;
    if (ns.error) g.failed.push({ node: node.id, message: ns.error.message, ...(ns.error.fix ? { fix: ns.error.fix } : {}), at: ns.error.at });
    // Images something made; an imported reference or canon picture is nobody's to judge.
    if (!JUDGED_TYPES.has(node.type)) continue;
    // The newest take of each slot and variant is the one in play; older ones are history.
    const newest = new Map<string, (typeof ns.takes)[number]>();
    for (const t of ns.takes) {
      if (t.kind !== "image") continue;
      const key = `${t.slot}:${t.variant}`;
      const had = newest.get(key);
      if (!had || t.created >= had.created) newest.set(key, t);
    }
    const open = [...newest.values()].filter(t => !t.verdict).map(t => `${node.id}/${t.id}`);
    if (open.length) g.waiting.push({ node: node.id, takes: open });
  }
  return g;
}

export async function folderAttention(project: string): Promise<AttentionReport> {
  const graphs: AttentionGraph[] = [];
  for (const slug of await listGraphSlugs(project)) {
    const both = await readBoth(graphDir(project, slug)).catch(() => null);
    if (both) graphs.push(graphAttention(slug, both.graph, both.state));
  }
  const totals = { waiting: 0, failed: 0, comments: 0, personComments: 0 };
  for (const g of graphs) {
    totals.waiting += g.waiting.reduce((n, w) => n + w.takes.length, 0);
    totals.failed += g.failed.length;
    totals.comments += g.comments.length;
    totals.personComments += g.comments.filter(c => c.person).length;
  }
  return { project, graphs, totals };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The report for a model: short, most pressing first, at most `limit` item lines. */
export function attentionText(r: AttentionReport, limit = 40): string {
  const t = r.totals;
  if (!t.waiting && !t.failed && !t.comments) return `Nothing needs attention in ${r.project}: every newest image has a verdict, nothing failed, every comment is resolved.`;
  const head = `${r.project}: ${t.personComments} comment(s) from a person, ${t.comments - t.personComments} other open comment(s), ${t.failed} failed node(s), ${t.waiting} image(s) without a verdict.`;
  const items: string[] = [];
  // A person's words first: they are the reason an agent was asked to look.
  for (const g of r.graphs) for (const c of g.comments.filter(c => c.person)) items.push(`${g.slug}  comment ${c.note}${c.on ? ` on ${c.on}` : ""} by ${c.author ?? "a person"}: "${clip(c.text, 160)}"`);
  for (const g of r.graphs) for (const f of g.failed) items.push(`${g.slug}  failed ${f.node}: ${clip(f.message, 140)}${f.fix ? ` Fix: ${clip(f.fix, 100)}` : ""}`);
  for (const g of r.graphs) for (const c of g.comments.filter(c => !c.person)) items.push(`${g.slug}  note ${c.note}${c.on ? ` on ${c.on}` : ""} by ${c.author ?? "?"}: "${clip(c.text, 100)}"`);
  for (const g of r.graphs) for (const w of g.waiting) items.push(`${g.slug}  no verdict ${w.node}: ${w.takes.slice(0, 6).join(", ")}${w.takes.length > 6 ? ` and ${w.takes.length - 6} more` : ""}`);
  const shown = items.slice(0, limit);
  const more = items.length - shown.length;
  return [
    head,
    ...shown.map(l => `  ${l}`),
    ...(more > 0 ? [`  … ${more} more line(s); pass a higher limit, or read one graph with ${tool("get")}.`] : []),
    `Mark a comment addressed with {op:"set", node:"<note>", settings:{resolved:true}} in ${tool("edit")}; answer it with a note op on the same node.`,
  ].join("\n");
}
