# Reference — MCP tools, CLI, and configuration

Complete reference for every tool, flag, and setting. See [PRESETS.md](./PRESETS.md) for the preset
catalog and [ARCHITECTURE.md](./ARCHITECTURE.md) for internals.

## Model selection

Since v0.7.0 the API names are GPT-Image-2.6: `flare` and `sunburst` resolve to `gpt-image-2.6-flare` / `gpt-image-2.6-sunburst` (the API default), `flare-2.6` / `sunburst-2.6` name them explicitly, and `flare-2.5` / `sunburst-2.5` keep 2.5. In v0.6.0 and earlier, `flare` / `sunburst` mean 2.5. The paragraphs below describe the subscription boundary, which is unchanged. Use the API only for work that needs it (full-size viewing, print, hero or brand assets, sizes or precision the subscription cannot give); everyday images stay on the subscription.

Also since v0.7.0, API-only: `complexity` (`low` \| `medium` \| `high`, GPT-Image-2.6 only; the API uses high when omitted) on `generate_image`, `preview_image_request`, `edit_image` and `upscale_image` (CLI `--complexity`), and custom sizes `WIDTHxHEIGHT` (multiples of 16, aspect 1:3 to 3:1, edges up to 3840, 655,360 to 8,294,400 pixels). Both are refused on the subscription before any request. API results add `API cost: $… for n request(s)` from the reported usage and `API key from: <source>`; sidecars record `usage` and `cost`; `preview_image_request` returns an `estimatedCost`. Rates and their date: [MODELS.md](MODELS.md#paid-api-prices-2026-11-28).

Every API request, from any tool, is checked against the spend limits before it is sent and recorded in the spend ledger: a per-call limit (the project's run limit, default $2, covering the whole tool call including `count` and series), the project day limit and ceiling (`studio.limits` in `.gptimage.json`, defaults $10 and $50), and a user-level limit across all projects (`~/.gptimage/config.json`, defaults $25 a day, ceiling $100). A refused request raises "Spend limit: ..." with the fix; nothing is sent and nothing switches to the subscription. `gpt-image studio budget` shows today's spend, direct calls as their own line. [Details](STUDIO.md#the-paid-api-phase-1d-2026-11-28).

For ChatGPT subscription usage, use `backend: "subscription"` and `image_model: "auto"`. OpenAI has announced Images 2.5 availability in Codex; this tool follows the server's renderer selection without pinning an older version. The endpoint does not report the actual renderer, so `auto` is not proof of a particular model version. No local model upgrade is needed to follow server selection. [Official announcement and verification evidence](MODELS.md#subscription-recheck-2026-09-11).

All eight tools that can generate images accept `image_model`: `auto`, `flare`, `sunburst`, `gpt-image-2.5-flare`, or `gpt-image-2.5-sunburst`. For `export_web_assets` this applies only when generating the source; for `remove_background` only with `use_model: true`; for `create_brand_board` only when `generate` tiles are requested. All accept an explicit `backend`; generated web sources and board tiles also accept `quality`.

Use `backend: "apikey"` to select a renderer, with separate API billing and `OPENAI_API_KEY`. Flare prioritizes speed; Sunburst prioritizes editing precision. Subscription only supports `auto`; a named renderer is rejected before requests. No fallback switches billing. `auto` uses the built-in API default (Sunburst) or the subscription server's selection; omitting the field inherits project/sidecar/environment defaults.

CLI equivalents: `--backend apikey --image-model flare` or `--image-model sunburst`. CLI/profile/environment values also accept full IDs, including dated snapshots. Profiles use camelCase `imageModel`. Explicit call values win. Sidecars store the resolved requested ID for replay. `GPT_IMAGE_MODEL` still selects the subscription's mainline director; never put an Image model ID there.

`xhigh` and `max` are available for GPT Image 2.5 API calls. Older known GPT Image models and unselected subscription renderers reject these quality levels locally. Existing size choices remain unchanged.

## MCP tools

Version 0.7.0 exposes twenty-two tools: thirteen image tools and nine Studio tools. The next release adds `studio_attention` (twenty-three). All image-producing tools **save to disk and return the path(s)**. The branding tools arrived in v0.6.0 and the Studio tools in v0.7.0; earlier tags retain their previous tool sets.

### Branding tools

`preview_image_request` accepts the same arguments as `generate_image` and returns the compiled request, reference roles, palette source and attempt bounds without provider access. `export_logo_kit` creates local logo families and website/social files from supplied artwork. `create_brand_board` composes exact color/font/logo boards with optional generated tiles. See the [complete branding contract and examples](BRANDING.md).

New generation fields: `brief`, `references`, `brand`, and `contact_sheet`. Reference roles are `subject`, `style`, `photography`, `texture`, `composition`, `palette`, and `logo`; the last two supply only colors. Sidecars and results report actual dimensions, alpha and diagnostic checks. `edit_image` accepts `brief`, `references`, and `preserve_unmasked` (true by default with a mask, preserving original pixels outside the editable region).

`compose_overlay.blocks[].font_file` and the social tools' `headline_font_file` / `subline_font_file` use static TTF/OTF/WOFF outlines, with explicit missing-glyph errors. Social tools also accept `brief`, `references`, and `brand`. SVG overlay logos are supported. `export_web_assets.fit` may be `cover` (existing default) or `contain` for icons.

### `generate_image`
Text-to-image via the preset compiler (or a raw prompt).

| param | type | notes |
|---|---|---|
| `subject` | string | What to depict. Use with a `preset`. |
| `preset` | enum | A style id (see PRESETS.md / `list_image_presets`). |
| `modifiers` | string[] | Composable overlays (lighting/mood/color/quality/angle). |
| `style` | object | Override any dimension: `medium, composition, subjectDetail, setting, lighting, camera, color, mood, detail`, plus `avoid: string[]` and `text`. |
| `prompt` | string | Raw prompt — full manual control; bypasses preset composition. |
| `transparent` | bool | Transparent background (logos/icons/3D). Forces PNG. |
| `background` | enum | `auto` \| `transparent` \| `opaque`. |
| `style_reference` | string[] | Image path(s) used for *style only* (brand match), not content. A **brand palette** is auto-extracted from these and anchored in the prompt (disable: profile `autoPalette: false` / `GPT_IMAGE_NO_AUTOPALETTE=1`). |
| `platform` | enum | Target platform: `instagram-feed`, `instagram-story`, `tiktok`, `x-post`, `linkedin-post`, `og-card`, `youtube-thumbnail`, `pinterest-pin`. Picks the native size and appends a safe-area composition constraint. Explicit `size` wins. |
| `proof` | bool | **Vision proof-loop**: checks text and artifacts via the subscription backend, including for API-generated images. Uses account quota and may regenerate (default ≤3 attempts, `GPT_IMAGE_PROOF_ATTEMPTS`). On when `style.text` is set. Disable for an API-only workflow; an `unverified` verdict means the check did not complete. |
| `count` | int 1–10 | N **independent** variations. |
| `series` | int 1–10 | N **consistent** images (first reused as a style ref for the rest). |
| `from_image` | string | Reload a prior image's sidecar as the base, then apply args on top. |
| `size` | enum or string | `auto`, `1024x1024`, `1536x1024`, `1024x1536`, `1024x1280`, `1280x1024`, `2048x2048`, `2048x1152`, `1152x2048`, or on the API a custom `WIDTHxHEIGHT` (rules above). Upstream support varies; inspect actual output dimensions. |
| `complexity` | enum | API with GPT-Image-2.6 only: `low` \| `medium` \| `high`. |
| `quality` | enum | `auto` \| `low` \| `medium` \| `high` \| `xhigh` \| `max` (last two: Image 2.5 and 2.6 API). On the subscription the server replaces it with `auto` and reports every image as `low` ([evidence](IMAGE-2.5-RESEARCH.md)). Only the API backend documents honouring it. |
| `format` | enum | `png` \| `jpeg` \| `webp`. |
| `output_path` | string | File, or a directory ending in `/`. Default `./generated-images/`. |
| `backend` | enum | `subscription` (default) \| `apikey`. |

### `edit_image`
Image-to-image: edit / restyle / variation / inpaint.

| param | type | notes |
|---|---|---|
| `image_paths` | string[] | One or more references (first is primary; up to 16). **Required.** |
| `instruction` | string | What to change (e.g. "replace the background with a beach"). |
| `mask_path` | string | PNG mask: transparent areas mark the region to regenerate (inpainting). |
| `preset` / `modifiers` / `style` / `subject` | — | Optional restyle on top of the edit. |
| `proof` | bool | Vision proof-loop on the result (default: on when `style.text` is set). |
| `platform` | enum | Reframe for a platform: native size + safe-area constraint (as in `generate_image`). |
| `count`, `size`, `quality`, `format`, `output_path`, `backend` | — | As above. |

### `upscale_image`
Detail-enhancing regeneration toward the 2K tier (aspect-preserving).

| param | type | notes |
|---|---|---|
| `image_path` | string | Source. **Required.** |
| `guidance` | string | Extra hint ("sharpen the text, remove noise"). |
| `size` | enum | Target. Defaults to the largest size matching the source aspect. |
| `quality`/`format`/`output_path`/`backend` | — | As above. |

### `export_web_assets`
Slice one image into production deliverables (all local).

| param | type | notes |
|---|---|---|
| `kind` | enum | `favicon` \| `og` \| `hero` \| `appicon`. **Required.** |
| `image_path` | string | Existing source. Omit to generate from `subject`. |
| `subject` / `preset` / `transparent` | — | Generate the source inline if no `image_path`. |
| `out_dir` | string | Output folder (default: a `./web` folder next to the source). |
| `base_name` | string | Filename stem (default = kind). |
| `format` | enum | Preferred for og/hero (`png`\|`jpeg`\|`webp`); icons are always PNG. webp/jpeg need `sharp`. |

Outputs: **favicon** → 16/32/48/180/512 PNG + `favicon.ico`; **appicon** → 48…1024 PNG;
**og** → 1200×630, 1080×1080, 1600×900; **hero** → responsive widths (640…1920, ≤ source).

### `remove_background`
Cut out any image → transparent PNG. Local keyer by default; `use_model` for busy backgrounds.

| param | type | notes |
|---|---|---|
| `image_path` | string | **Required.** |
| `output_path` | string | Default `<image>-cutout.png`. |
| `tolerance` | int 0–180 | Local keyer: color tolerance vs the sampled background (default 28). |
| `use_model` | bool | Busy/photographic background: the model re-renders the subject on a chroma field (one subscription generation), then the keyer cuts that. ⚠ A REGENERATION, not pixel-preserving — verify fine detail/labels on the subject. |

### `compose_overlay`
Composite **exact text** (real installed fonts — spelling exact by construction) and/or the **real
logo asset** onto an image, deterministically. The premium social workflow: generate a text-free
plate (`social-bg-plate` / `concept-hero`), set the headline here. Text rasterization needs `sharp`.

| param | type | notes |
|---|---|---|
| `image_path` | string | The plate to composite onto. **Required.** |
| `blocks` | object[] | `{ text, position, font_family, font_size, font_weight, color, accent_word, accent_color, scrim, letter_spacing, line_height, max_width_ratio, uppercase }`. Positions: `top/center/bottom` × `left/center/right`. `accent_word` inks one word of the text in `accent_color`. `scrim` omitted = **auto legibility guard**: contrast under the block is measured and a soft plate is slipped behind type below 2.5:1. |
| `logo` | object | `{ path, position, width_ratio (default 0.14), opacity }` — the real PNG or self-contained outlined SVG asset, never model-drawn. |
| `platform` | enum | Keep overlays inside this platform's UI safe areas. |
| `output_path` | string | Default `<image>-final.png`. |
| `format` | enum | `png` (default) \| `jpeg` \| `webp`. |

### `create_social_card`
The complete premium social workflow in **one call**: generates a text-free plate (art steered to
the zone opposite the headline), then sets headline/subline/logo deterministically. Use instead of
`generate_image` + `style.text` whenever the copy must be exact. Returns the final card AND the
reusable plate path.

| param | type | notes |
|---|---|---|
| `headline` | string | Set verbatim. **Required.** |
| `accent_word` / `accent_color` | string | One word inked in the accent (default accent: brand palette dominant, else `#8b0f24`). |
| `subline` | string | Secondary line, placed opposite the headline. |
| `headline_position` | enum | Default `top-left`; the plate's art goes to the opposite third. |
| `headline_font` / `subline_font` / `headline_color` / `subline_color` / `uppercase` | — | Type controls. |
| `logo` | object | As in `compose_overlay`. |
| `platform` | enum | Default `instagram-feed`. Applies to plate size AND overlay safe areas. |
| `plate_subject` / `plate_preset` | — | Default: "a quiet premium material study" on `social-bg-plate`; try `concept-hero` for a photographic hero object. |
| `style_reference` | string[] | Brand anchor for the plate + auto-palette. |
| `quality` / `output_path` / `backend` | — | As above. |

### `create_social_carousel`
N `create_social_card` slides that read as **one campaign**: slide 1's plate is generated first and
reused as a style reference for every later plate. Each slide's copy is exact by construction.
Costs N sequential generations.

| param | type | notes |
|---|---|---|
| `slides` | object[] | `{ headline, accent_word?, subline? }` per slide (1–10). **Required.** |
| shared type/logo/platform/plate params | — | As in `create_social_card`, applied to every slide. |
| `output_dir` / `base_name` | string | Slides land as `<base_name>-1.png`, `-2.png`, … |

### `strip_image_metadata`
Rewrite a PNG/JPEG/WebP container keeping only what's needed to display the pixels — drops EXIF,
XMP, IPTC, comments and **C2PA content-credential manifests** (AI-provenance markers). Lossless:
pixel data is copied verbatim, never re-compressed. Images generated by this tool are **already
stripped automatically on save** (`GPT_IMAGE_KEEP_METADATA=1` to opt out) — use this tool for
images from elsewhere. Note: this removes *metadata* provenance only; it cannot remove a watermark
encoded in the pixels themselves.

| param | type | notes |
|---|---|---|
| `image_path` | string | Image to scrub. **Required.** |
| `output_path` | string | Default: overwrite in place (pixels unchanged). |

### `list_image_presets`
Returns the catalog (`presets`, `modifiers`, `categories`), a `usage` line, and a `playbook` for
agents. Optional `category` filter.

### Studio tools (v0.7.0)

Node-graph workflows. The subscription renders by default; a node uses the paid API only with `renderer: "api"`, or as a `finish` node, under spend limits. Full guide, storage contract and CLI: [STUDIO.md](STUDIO.md). Every tool takes an optional `project` (default: this project).

| Tool | Purpose | Key inputs |
| --- | --- | --- |
| `studio_guide` | Node types with every setting, ops, running, handoff, shot language, worked example; topic `renderer` for the paid API rule, ladder, costs and limits | `topic`, `renderer` |
| `studio_attention` | What needs someone across every graph of a project: a person's open comments first, then failed nodes, other open notes, and image takes whose newest version has no verdict | `project`, `limit` (item lines, default 40) |
| `studio_list` | Graphs in a project, or every folder with graphs | `project`, `all_projects` |
| `studio_get` | Text snapshot, or one node in full with take paths | `graph`, `node` |
| `studio_create` | Create from nodes (your refs) and connections, all or nothing; or `copy_from` another graph; or a `recipe` | `name`, `nodes`, `connections`, `groups`, `copy_from`, `recipe`, `subject`, `path` |
| `studio_edit` | Apply ops together or not at all | `graph`, `ops`, `expect_revision` |
| `studio_run` | Start a background run; unchanged slots are reused; dry runs estimate paid cost | `graph`, `scope`, `nodes`, `new_take`, `concurrency`, `dry_run`, `resume`, `stop`, `wait_seconds`, `max_run_cost`, `max_day_cost` (lower only) |
| `studio_status` | Progress, generations spent, new take paths, errors with fixes | `graph`, `job`, `wait_seconds` |
| `studio_view` | Labelled review sheet and preview paths; zoom, blind pair, study an admired image; `page` writes a static side-by-side page for a person (takes by case, readings, deviations, costs, matching crops, no verdicts); `serve` starts the read-only viewer | `graph`, `nodes`, `all_takes`, `overlays`, `zoom`, `pair`, `study`, `page` (`{out?, zoom?, title?}`), `serve` |
| `studio_budget` | Today's paid spend, limits, grants and ledger; records an owner's approval as a grant (never on its own) | `graph`, `grant: {amount, words, approved_by, graph?, expires?}` |

On subscription nodes Studio quality is `low` (default), `medium` or `high`, sent with `backend: "subscription"` and `image_model: "auto"`. API nodes send `backend: "apikey"` with the resolved model and accept `xhigh`, `max`, custom sizes and complexity.

## CLI

```
gpt-image "<prompt>" [options]                      # raw prompt
gpt-image --subject "<thing>" --preset <id> [...]   # compiled
gpt-image --upscale <path> | --edit <path> | --web <kind> | --remove-bg <path>
gpt-image --presets [category] | --check
gpt-image --subject "<thing>" --preview [--brief brief.json]
gpt-image studio <list|guide|get|create|edit|run|status|sheet|events|view> ...   # see STUDIO.md
gpt-image --logo-kit kit.json | --brand-board board.json
```

| flag | meaning |
|---|---|
| `--subject <text>` | What to depict (with `--preset`). |
| `--preset <id>` | Curated style. |
| `--modifier <id>` | Layer a modifier (repeatable). |
| `--style.<dim> <text>` | Override a dimension (e.g. `--style.lighting "neon glow"`); `--style.avoid a,b`, `--style.text "SALE"`. |
| `--transparent` | Transparent background. |
| `-n, --count <N>` | N independent variations. |
| `--series <N>` | N consistent images. |
| `--from <image>` | Reproduce/tweak from a sidecar. |
| `--style-ref <path>` | Style/brand reference (repeatable; auto-palette anchor). |
| `--platform <id>` | Platform target: native size + safe-area composition. |
| `--proof` / `--no-proof` | Force / skip the vision proof-loop (default: on when `--style.text` is set). |
| `--use-model` | With `--remove-bg`: model-assisted cutout for busy backgrounds. |
| `--upscale <path>` / `--guidance <text>` | Upscale to 2K. |
| `--edit <path>` / `--instruction <text>` / `--mask <path>` | Edit / inpaint. |
| `--web <kind>` / `--image <path>` | Export web assets (source = `--image` or generated). |
| `--remove-bg <path>` | Background cutout. |
| `--strip-metadata <path>` | Scrub EXIF/XMP/C2PA provenance, lossless (default in place; `-o` to write elsewhere). |
| `--presets [category]` | Print the catalog (JSON). |
| `--size`, `-q/--quality`, `-f/--format`, `-b/--backend` | Output controls. |
| `-o/--out <path>` | Output file or directory. |
| `--check` | Validate the session (no quota spent). |
| `-h/--help` | Full help. |

CLI prints the saved path(s) to **stdout**; status/errors to **stderr**.

## Project brand profile — `.gptimage.json`

Placed at a project root; auto-found by walking up from `CLAUDE_PROJECT_DIR` / cwd. Applied as
defaults to every `generate_image` (per-call args override). Edits/upscales inherit the operational
defaults `outputDir`, `backend`, and `imageModel`. Paths resolve relative to the profile's own location.

```jsonc
{
  "preset": "flat-vector",
  "modifiers": ["minimal"],
  "style": { "color": "navy, coral and cream palette", "mood": "confident, modern" },
  "styleReference": ["./brand/hero.png"],   // strongest anchor: every gen matches this image
  "platform": "instagram-feed",             // default platform target (native size + safe areas)
  "autoPalette": true,                      // anchor colors to styleReference's real palette (default)
  "proof": true,                            // force the vision proof-loop on every generation
  "avoid": ["watermark", "stock-photo look"],
  "size": "1536x1024",
  "format": "png",
  "background": "auto",
  "outputDir": "./public/img",
  "backend": "subscription"
}
```

## Sidecars

Every output writes `<image>.<ext>.json` with the full spec (subject, preset, modifiers, style,
settings, compiled + model-revised prompt, references). `--from` / `from_image` reload it. Disable
with `GPT_IMAGE_NO_SIDECAR=1`.

## Environment variables

| var | default | purpose |
|---|---|---|
| `GPT_IMAGE_MODEL` | `gpt-6-astra` | Subscription routing model id. Availability depends on the account and upstream endpoint. |
| `GPT_IMAGE_API_MODEL` | `gpt-image-2.6-sunburst` (2.5 before v0.7.0) | API renderer; `flare` / `sunburst` (2.6), `flare-2.5` / `sunburst-2.5`, or a full model ID. Explicit `image_model` wins. |
| `GPT_IMAGE_BACKEND` | `subscription` | Default backend. |
| `OPENAI_API_KEY` | — | Used only by the API backend. If unset, the project's `.secrets`, then `~/.gptimage/secrets`, are read ([setup](SETUP.md#paid-api-key)). |
| `GPT_IMAGE_SECRETS_HOME` | home directory | Where the user-level `.gptimage/secrets` is looked for. |
| `GPT_IMAGE_AUTH_FILE` | `~/.codex/auth.json` | Pin to a specific account's token file. |
| `CODEX_HOME` | `~/.codex` | Override the Codex home. |
| `GPT_IMAGE_OUTPUT_DIR` | `./generated-images` | Default save directory. |
| `GPT_IMAGE_PROFILE` | auto-found | Explicit path to a `.gptimage.json`. |
| `GPT_IMAGE_INLINE` | off | `1` = also return the image inline in MCP results. |
| `GPT_IMAGE_NO_SIDECAR` | off | `1` = don't write sidecars. |
| `GPT_IMAGE_TIMEOUT_MS` | `300000` | Total request timeout. |
| `GPT_IMAGE_STALL_MS` | `120000` | Abort if the stream stalls this long. |
| `GPT_IMAGE_MAX_RETRIES` | `3` | Auto-retries on 429/5xx/network. |
| `GPT_IMAGE_PROOF_MODEL` | `gpt-6-astra` | Model used by the vision proof-loop. |
| `GPT_IMAGE_PROOF_ATTEMPTS` | `3` | Max generation attempts in the proof-loop (1–5). |
| `GPT_IMAGE_PROOF_TIMEOUT_MS` | `120000` | Proofread request timeout. |
| `GPT_IMAGE_NO_AUTOPALETTE` | off | `1` = never auto-extract a brand palette from style refs. |
| `GPT_IMAGE_KEEP_METADATA` | off | `1` = keep the model's original container bytes (EXIF/XMP/C2PA provenance is stripped on save by default). |
