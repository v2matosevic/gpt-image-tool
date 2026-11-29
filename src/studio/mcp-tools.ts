// The studio_* MCP tools. Schemas stay small (every schema costs context in every terminal);
// studio_guide carries the detail. Results are text an agent can act on, with absolute paths to open.

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { budgetReport, createGraph, createText, editGraph, editText, getGraph, listGraphs, lookCloser, pageGraph, runGraph, serveDetached, statusReport, studyImage, viewGraph } from "./api.js";
import { guide, GUIDE_TOPICS } from "./guide.js";
import { StudioError, refusalText, resolveProject } from "./store.js";

const project = z.string().optional().describe("Project folder. Default: this project. Pass another project's path to read or copy from it.");
const graph = z.string().describe("Graph slug (studio_list shows them).");

function text(t: string) { return { content: [{ type: "text" as const, text: t }] }; }
function failure(e: unknown) {
  if (e instanceof StudioError) {
    return { isError: true, content: [{ type: "text" as const, text: `Studio refused [${e.code}]: ${refusalText(e)}\nNothing was changed.` }] };
  }
  return { isError: true, content: [{ type: "text" as const, text: `Studio failed: ${e instanceof Error ? e.message : String(e)}` }] };
}
const wrap = <A>(fn: (a: A) => Promise<string>) => async (a: A) => { try { return text(await fn(a)); } catch (e) { return failure(e); } };

const nodeShape = z.object({
  ref: z.string().describe("Your id for this node, used in connections."),
  type: z.string().describe("prompt | style | list | reference | generate | edit | process | finish | gallery | handoff | implementation | canon | note"),
  settings: z.record(z.unknown()).optional(),
  label: z.string().optional(),
  group: z.string().optional(),
}).passthrough();

export function registerStudioTools(server: McpServer) {
  server.registerTool("studio_guide", {
    title: "Studio guide: node graphs for image work",
    description: "How Studio works: node types and their exact settings, edit ops, running, handoff to code, shot language and a worked example. Read it before your first studio_create.",
    inputSchema: { topic: z.enum([...GUIDE_TOPICS, "all"]).optional().describe("Default all."), renderer: z.enum(["subscription", "api"]).optional().describe("The renderer you are about to use: lessons learned on it are listed first (default subscription)."), project },
  }, wrap(async a => {
    const { memoryBrief } = await import("./memory.js");
    const memory = await memoryBrief(resolveProject(a.project), 5, a.renderer ?? "subscription").catch(() => "");
    return guide(a.topic ?? "all") + (memory ? `\n\n# What this project has learned\n\n${memory}` : "");
  }));

  server.registerTool("studio_attention", {
    title: "What needs attention across the folder",
    description: "One call over every graph in the project: comments a person left that nobody has resolved, nodes whose last attempt failed, and images whose newest take has no verdict. Start here when asked to look at Studio work; then read one graph with studio_get.",
    inputSchema: { project, limit: z.number().int().min(1).max(200).optional().describe("Item lines to show, most pressing first (default 40).") },
  }, wrap(async a => {
    const { folderAttention, attentionText } = await import("./attention.js");
    return attentionText(await folderAttention(resolveProject(a.project)), a.limit ?? 40);
  }));

  server.registerTool("studio_list", {
    title: "List Studio graphs",
    description: "Graphs in a project with revision, size and last run, and the project's canon entries (named characters, places, products, looks). all_projects lists every folder on this machine that has graphs instead.",
    inputSchema: { project, all_projects: z.boolean().optional().describe("List every folder with graphs, newest first, instead of one project's graphs.") },
  }, wrap(async a => {
    if (a.all_projects) {
      const { listProjects } = await import("./projects.js");
      const all = await listProjects();
      return all.projects.length ? `Folders with Studio graphs (newest first):\n${all.projects.map(p => `  ${p.project}  ${p.graphs} graph(s)${p.touched ? `  touched ${p.touched}` : ""}`).join("\n")}` : "No folders with Studio graphs yet.";
    }
    const r = await listGraphs({ project: a.project });
    const canon = r.canon.length ? `\nCanon (use with a canon node):\n${r.canon.map(c => `  ${c.name}  ${c.kind}  ${c.images} image(s)  "${c.description.slice(0, 100)}${c.description.length > 100 ? "…" : ""}"`).join("\n")}` : "";
    if (!r.graphs.length) return `No Studio graphs in ${r.project}. Create one with studio_create (see studio_guide).${canon}`;
    return `Studio graphs in ${r.project}:\n${r.graphs.map((g: any) => g.error ? `  ${g.slug}: unreadable (${g.error})` : `  ${g.slug}  "${g.name}"  rev ${g.revision}  ${g.nodes} nodes  updated ${g.updated}${g.lastRun ? `  last run ${g.lastRun.job} ${g.lastRun.status}` : ""}`).join("\n")}${canon}`;
  }));

  server.registerTool("studio_get", {
    title: "Read a Studio graph",
    description: "Text snapshot of a graph (nodes, status, takes, notes, issues, next steps), or one node in full with every take's file path, verdicts and notes.",
    inputSchema: { graph, node: z.string().optional().describe("Node id for full detail."), project },
  }, wrap(async a => {
    const r = await getGraph(a.graph, { project: a.project, node: a.node });
    return "node" in r && r.node ? JSON.stringify(r.node, null, 2) : (r as any).snapshot;
  }));

  server.registerTool("studio_create", {
    title: "Create a Studio graph",
    description: "Create a graph from nodes (with your own refs) and connections; handles are chosen by type. All or nothing: any error names its fix and nothing is written. Or copy_from another graph, including from another project. Or recipe (lookbook, character-sheet, product-set, storyboard, page-mock) with subject (and path for product-set): a ready graph to edit.",
    inputSchema: {
      name: z.string(), slug: z.string().optional().describe("Default: from the name."),
      nodes: z.array(nodeShape).optional(),
      connections: z.array(z.object({ from: z.string(), to: z.string(), to_handle: z.string().optional(), from_handle: z.string().optional() })).optional(),
      groups: z.array(z.object({ id: z.string(), stage: z.string().describe("concept | sketch | art | final | free text"), label: z.string().optional() })).optional(),
      copy_from: z.object({ graph: z.string(), project: z.string().optional() }).optional(),
      recipe: z.string().optional().describe("lookbook | character-sheet | product-set | storyboard | page-mock (studio_guide topic recipes)."),
      subject: z.string().optional().describe("What the recipe's images are of."),
      path: z.string().optional().describe("product-set: the product photo."),
      project,
    },
  }, wrap(async a => {
    const r = await createGraph({ name: a.name, slug: a.slug, nodes: a.nodes, connections: a.connections, groups: a.groups, copy_from: a.copy_from, recipe: a.recipe, subject: a.subject, path: a.path }, { project: a.project });
    return createText(r);
  }));

  server.registerTool("studio_edit", {
    title: "Edit a Studio graph",
    description: "Apply a list of ops together or not at all: add, remove, set, prompt_edit, connect, disconnect, group, ungroup, move, layout, rename, select, pick, approve, reject, clear_verdict, predict, note, answer, critique, judge_pair, canon_save. Shapes are in studio_guide topic ops. An agent must record a look (answer or critique) before approve; put both in one call.",
    inputSchema: {
      graph, ops: z.array(z.record(z.unknown()).describe('e.g. {op:"set", node:"gen", settings:{quality:"high"}}')).min(1),
      expect_revision: z.number().int().optional().describe("Refuse if the graph definition (nodes, settings, connections) changed since this revision. Verdicts and takes are state and do not move it."), project,
    },
  }, wrap(async a => {
    const r = await editGraph(a.graph, a.ops, { project: a.project, expectRevision: a.expect_revision });
    return editText(r);
  }));

  server.registerTool("studio_run", {
    title: "Run a Studio graph",
    description: "Start a background run and return its job id; unchanged slots are reused, never regenerated. Nodes render on the subscription unless they say renderer api (or are finish nodes): those spend money inside the spend limits, and the run stops cleanly, resumable, at a limit. scope: all | <id> | <id>+ (downstream). dry_run plans without spending: the compiled prompt of one slot per node and the estimated API cost. resume continues a stopped run; stop asks the live run to stop.",
    inputSchema: {
      graph, scope: z.string().optional(), nodes: z.array(z.string()).optional().describe("Run exactly these nodes."),
      new_take: z.boolean().optional().describe("Render one more take per slot in scope."),
      concurrency: z.number().int().min(1).max(3).optional(), dry_run: z.boolean().optional(), resume: z.boolean().optional(), stop: z.boolean().optional(),
      max_run_cost: z.number().min(0).optional().describe("Lower this run's API spend limit, in dollars (cannot raise it)."),
      max_day_cost: z.number().min(0).optional().describe("Lower today's API spend limit for this run, in dollars (cannot raise it)."),
      wait_seconds: z.number().int().min(0).max(30).optional().describe("Wait for the run up to this long before returning (default 20)."), project,
    },
  }, wrap(async a => {
    const limits = a.max_run_cost !== undefined || a.max_day_cost !== undefined ? { run: a.max_run_cost, day: a.max_day_cost } : undefined;
    const r: any = await runGraph(a.graph, { scope: a.scope, nodes: a.nodes, newTake: a.new_take, concurrency: a.concurrency, dryRun: a.dry_run, resume: a.resume, stop: a.stop, limits, waitSeconds: a.wait_seconds ?? 20 }, { project: a.project });
    if (a.stop) return r.message;
    const plan = r.plan ? `\nPlan: ${r.plan.nodes.map((n: any) => `${n.node} ${n.toRun}/${n.slots}${n.estimate ? "?" : ""}${n.cost !== undefined ? ` (api, ~$${n.cost.toFixed(2)})` : ""}`).join(", ") || "(nothing)"}${r.plan.skipped.length ? `\nSkipped: ${r.plan.skipped.map((s: any) => `${s.node} (${s.reason}${s.fix ? `; ${s.fix}` : ""})`).join("; ")}` : ""}${r.plan.staleAfter.length ? `\nOut of scope, will be out of date afterwards: ${r.plan.staleAfter.join(", ")}` : ""}` : "";
    const head = r.job ? `Job ${r.job}${r.resumeOf ? ` (resumes ${r.resumeOf})` : ""}. ${r.message}` : r.message;
    return `${head}${plan}${r.report ? `\n\n${r.report.text}` : ""}`;
  }));

  server.registerTool("studio_budget", {
    title: "Paid API budget",
    description: "Limits, today's API spend, and the owner's grants for this project. Past a limit, ask the owner once with the amount the work needs; only after they approve in chat, record it here with grant (amount in dollars, their words, who approved). Never record a grant nobody gave, and never ask in a loop. A grant ends with the local day; a hard ceiling caps the day whatever is granted.",
    inputSchema: {
      graph: z.string().optional().describe("Show what this graph can spend (and scope a grant to it)."),
      grant: z.object({
        amount: z.number().positive().describe("Dollars the owner approved."),
        words: z.string().min(1).describe("What the owner said when approving, word for word."),
        approved_by: z.string().min(1).describe("Who approved: the owner's name."),
        graph: z.string().optional().describe("Limit the grant to one graph (default: the whole project)."),
        expires: z.string().optional().describe("ISO time today; default the end of the local day."),
      }).optional(),
      project,
    },
  }, wrap(async a => (await budgetReport({ project: a.project, graph: a.graph, source: "agent", grant: a.grant ? { amount: a.grant.amount, words: a.grant.words, approvedBy: a.grant.approved_by, graph: a.grant.graph ?? a.graph, expires: a.grant.expires } : undefined })).text));

  server.registerTool("studio_status", {
    title: "Follow a Studio run",
    description: "Progress of a run (latest by default): slots done, generations spent, new take paths, errors with fixes. Waits up to wait_seconds (default 20, max 30) for the run to finish.",
    inputSchema: { graph, job: z.string().optional(), wait_seconds: z.number().int().min(0).max(30).optional(), project },
  }, wrap(async a => {
    const r: any = await statusReport(a.graph, { project: a.project, job: a.job, waitSeconds: a.wait_seconds ?? 20 });
    return r.text;
  }));

  server.registerTool("studio_view", {
    title: "Look at Studio results",
    description: "Write one labelled review sheet of the current outputs (or, with page, a static side-by-side page for a person) (or every take; each cell is labelled with the setting that differs, with a palette strip) and return it with preview and full-size paths. zoom crops a region at full resolution (hands, text, edges vanish when downsized); pair makes a blind A/B sheet to judge with the judge_pair op. study reads an image someone admires (a file, or a take with graph) and returns its measurements plus shot language as a ready style node; graph is optional for a file.",
    inputSchema: { graph: graph.optional(), study: z.string().optional().describe('Image to learn a look from: a file path, or a take ref like "ref/t1" with graph. One vision request.'), nodes: z.array(z.string()).optional(), all_takes: z.boolean().optional().describe("Every take, not just current outputs."),
      overlays: z.array(z.enum(["grid", "palette", "histogram"])).optional().describe("grid: thirds lines and the visual-weight centre; palette: colour shares; histogram: lightness. Default palette."),
      zoom: z.object({ take: z.string(), region: z.union([z.string(), z.tuple([z.number(), z.number(), z.number(), z.number()])]) }).optional().describe('{take:"gen/t3", region:"bottom-right"} (a thirds cell) or region:[x,y,w,h] as fractions.'),
      pair: z.array(z.string()).optional().describe('Two takes, e.g. ["gen/t3","gen/t5"]: a blind A/B sheet in random order.'),
      page: z.object({ out: z.string().optional().describe("Folder for index.html and the copied images (default: the graph's views/page-<time>)."),
        zoom: z.array(z.string()).optional().describe('Matching crops: "x,y,w,h" fractions for every case, "5:x,y,w,h=label" for case 5 only.'), title: z.string().optional() }).optional()
        .describe("Write a self-contained static page for a person: takes grouped by list item, nodes side by side, readings, deviations and costs, click for full size. No verdicts. Uses nodes when given."),
      serve: z.boolean().optional().describe("Also start the read-only browser viewer for a person (127.0.0.1; exits after 30 idle minutes)."), project },
  }, wrap(async a => {
    if (a.study) return (await studyImage(a.study, { project: a.project, graph: a.graph })).text;
    if (!a.graph) throw new StudioError("BAD_INPUT", "studio_view needs graph (or study with an image path).", 'studio_view {graph:"my-graph"}; studio_list shows the graphs.');
    if (a.page) return (await pageGraph(a.graph, { project: a.project, nodes: a.nodes, zoom: a.page.zoom, out: a.page.out, title: a.page.title })).text;
    if (a.zoom || a.pair) return lookCloser(a.graph, { project: a.project, zoom: a.zoom as any, pair: a.pair as any });
    const sheet = (await viewGraph(a.graph, { project: a.project, nodes: a.nodes, allTakes: a.all_takes, overlays: a.overlays })).text;
    if (!a.serve) return sheet;
    const v = await serveDetached(a.graph, { project: a.project });
    return `Viewer: ${v.url} (read-only, local only; exits after ${v.idleMinutes} idle minutes)

${sheet}`;
  }));
}
