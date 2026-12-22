---
name: update-arena-code-data
description: Refresh the Arena Agent Code and Agent Chat leaderboard scores and costs (Hugging Face mirror) and Time per task (P50) values (arena.ai board pages) in llm-coding-stats, add newly ranked models, and look up their AA-Omniscience v1.1 net scores. Use when asked to refresh, sync, compare, or validate Agent Code / Agent Chat scores, costs, time values, or Omniscience values. Code and Chat (non-agent) leaderboards were retired in #160 and are no longer supported.
---

# Update Arena Agent Data

Fetch and update leaderboard scores and costs with the bundled deterministic script; do not copy scores or costs manually from rendered page text. Refresh Time per task values with the browser procedure below into `scripts/agent-time-p50.json`, then apply them with `scripts/backfill-agent-time.ts`; never hand-edit `timePerTask` in the registries.

## Scope

- Active boards: `agent-code` → `app/data/agent-code-models.ts`, `agent-chat` → `app/data/agent-chat-models.ts`.
- Retired: the non-agent Code (WebDev) and Chat (Text) boards. Their registries were removed in #160. The script rejects `--leaderboard code` and `--leaderboard chat`. Do not revive them.
- An invocation without a board selection targets **both** `agent-code` and `agent-chat`. Run each board separately with `--leaderboard`. Never copy scores, costs, or times between boards. Never report overall completion when only one board was checked.
- The script's default is `agent-code`, so always pass `--leaderboard` explicitly.

## Sources

- Scores and costs: the Hugging Face dataset `lmarena-ai/leaderboard-dataset` (CC-BY-4.0), read through `https://datasets-server.huggingface.co/filter`. Config `agent_capability` (scores) and `agent` (`cost_per_task_p50`), split `latest`. Filter by `category` (`code` or `chat`) and page 100 rows at a time until `num_rows_total` is reached.
- Time per task (P50, minutes): each board's own arena.ai page — `https://arena.ai/leaderboard/agent/code` and `https://arena.ai/leaderboard/agent/chat` — "Time per task (P50)" column in the Model Ranking list. The Hugging Face `agent` config has no time field (only `cost_per_task_p50` and `output_tokens_per_task_p50`), so times cannot come from the mirror. Extract them in a real browser (see "Time per task") into `scripts/agent-time-p50.json` (`code` and `chat` sections, keyed by Arena display name, `null` for N/A).
- Attribution must be kept when republishing scores, for example: "Agent leaderboard scores © Arena (lmarena-ai), via the lmarena-ai/leaderboard-dataset Hugging Face dataset, CC-BY-4.0. Filtered and mapped for this app."
- AA-Omniscience values come from artificialanalysis.ai. See "AA-Omniscience" below.

## Workflow

1. Confirm the repository root and run a dry run for each board:

   ```bash
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-code
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-chat
   ```

2. Review the output. Treat these as blockers before writing:
   - fewer than 20 category rows, or an incomplete payload;
   - any row without a finite `index_score`, or rows that disagree on `leaderboard_publish_date`;
   - an incorrect organization-to-provider mapping;
   - unexpected aliases, or several source names mapping to one target;
   - a large score movement that looks inconsistent with the leaderboard;
   - an incomplete Time per task extraction (extracted rows do not equal the expanded ranking count, a time cell does not parse as minutes/seconds/N/A, or a display name repeats within one board section).
   Resolve the findings and retry. Do not end the task or ask the user at this point.
3. Apply the update only after the dry run is credible:

   ```bash
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-code --write
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-chat --write
   ```

4. Inspect the diff. Existing entries should change only in `arenaScore` and `costPerTask` (plus evidence-backed `canonicalId` corrections; `timePerTask` changes land in step 6). New entries need verified metadata. The list stays sorted by score, descending.
5. If the script prints `AA-Omniscience lookup needed for new models: ...` with one or more names, complete the AA-Omniscience step below for those models.
6. Refresh Time per task for **both** boards (see "Time per task" below): extract each board's ranking from its arena.ai page, regenerate `scripts/agent-time-p50.json`, and apply it with `npx tsx scripts/backfill-agent-time.ts`. Review the backfill report (matched, written, unmatched page rows, registry entries with no row) and resolve display-name aliases on evidence before continuing. A time-only refresh (no score update requested) runs this step alone.
7. Rerun the dry run after writing and resolve any new findings.
8. Run the repository checks:

   ```bash
   npm run typecheck
   npm run lint
   ```

9. Report for each board: the publish date, parsed row count, matched count, changed count, added models with verified mappings, unmatched repository models, canonical identity decisions (attached, no known id, or still missing), the Omniscience lookups, and the time coverage (extraction date, page rows, matched, `timePerTask` written, N/A count, unmatched page rows, registry entries with no leaderboard row).

## Canonical identity (canonicalId)

`canonicalId` identifies the model across providers and plans. Existing IDs are preserved; new entries use reviewed decisions in `references/opencode-go-canonical.json`. A string attaches an ID and `null` records no known ID. New entries require a reviewed decision: a verified ID or explicit `null`. Missing decisions stop the update before writing. Do not guess an ID: check models.dev, the OpenCode Go plan catalog, the checked-in snapshot, and provider sources for the exact model and version. Backfill existing entries only with evidence.

## Time per task (timePerTask)

`timePerTask` is Time per task (P50, **minutes**) from each board's own arena.ai leaderboard page. The Hugging Face mirror has no time field, so this step reads the board pages in a real browser and regenerates `scripts/agent-time-p50.json` (`code` section → `app/data/agent-code-models.ts`, `chat` section → `app/data/agent-chat-models.ts`). The two sections are independent: never copy a value from one board to the other, and never reuse a previous snapshot value for a row the page no longer shows.

Procedure for each board (`agent/code`, then `agent/chat`):

1. Open the board page in the real browser (browse/browser skill; plain HTTP clients get a Cloudflare 403 — observed 2026-12-17) and wait for the page to settle. If a bot check blocks the tab, follow the browser skill's handoff rules; if extraction stays impossible, stop this step and report the snapshot date as unchanged instead of silently keeping stale values as current.
2. Locate the Model Ranking list (`ol[aria-label="Model Ranking"]`). It initially renders only the top 15 rows. Click the "View all" button directly below that list (take its snapshot ref from a snapshot scoped to the ranking; the page can contain a second "View all" elsewhere — verify by re-reading the list and confirming the row count grew to the full ranking, e.g. 79 rows on 2026-12-17). If the count is still 15, you clicked the wrong button.
3. Read every row's text (`innerText` lines). Row shape is `rank | display name | score | $cost | time`, **except** rows carrying a "Preliminary" badge insert an extra field (shifting fixed positions): always take the display name as the second field and the time as the **last** field, never a fixed fifth field.
4. Verify the extracted row count equals the expanded list's child count (and is at least 20). Convert each time cell to minutes: `"46.5 min"` → `46.5`, `"17 min"` → `17`, `"45 s"` → `45/60` rounded to 4 decimal places (`0.75`), `"N/A"` → `null`. A display name repeated within one board section is a blocker.
5. Regenerate `scripts/agent-time-p50.json` in page (rank) order, updating the `_comment` with the extraction date and the board snapshot date shown on the page. Keep the sections separate.
6. Apply it from the repository root: `npx tsx scripts/backfill-agent-time.ts`. The snapshot is authoritative and the script is idempotent: a `null` omits `timePerTask`, and a registry entry absent from its board section loses `timePerTask`. Never hand-edit `timePerTask` in the registries. Re-running must produce no diff.

Review the backfill report for each board (`entries matched`, `timePerTask written`, unmatched page rows, registry entries with no leaderboard row) and check the arithmetic: matched + unmatched page rows = page rows; written = numeric matched rows.

- **Unmatched page row with no registry entry yet** (e.g. `GPT-6.3 Astra (Medium)` on 2026-12-17): keep the row in the snapshot, report it, and leave entry creation to the score refresh. Never invent a registry entry during the time step.
- **Unmatched page row caused by display-name drift** for an existing entry: establish identity on evidence (same release per the entry's `canonicalId`, score, and page/model pages — the same exact-identity rules), then add the display name → registry name mapping to `ALIASES` in `scripts/backfill-agent-time.ts` and rerun. (Example, 2026-12-17: page `Muse Ember 1.0 (Max)` → `muse-ember-max`, whose `canonicalId` is `meta/muse-ember-1.0`.) Never alias a merely similar name.
- **Registry entry with no leaderboard row**: a model that left the board. It stays in the registry (see Agent board rules) and loses `timePerTask` by design. List it in the report.

Spot-check after applying: `grep -c timePerTask` on each registry, and confirm at least one freshly extracted value per board landed on the right registry entry (a model whose previous snapshot value was `null` is the strongest check).

## AA-Omniscience

The chart on the app's Pareto view filters and labels models by their AA-Omniscience v1.1 Net Score. The values live in `app/data/omniscience-v11.ts`, keyed by the repository model `name`. The map is shared by `agent-code` and `agent-chat`.

**Only look up models that the script reports as newly added.** The lookup is slow, so do not re-check existing entries on every refresh. An existing entry's score changes only when someone asks for a re-check.

Procedure for each newly added model:

1. Find the AA model slug and the effort level. Start from the model's AA page or from `https://artificialanalysis.ai/evaluations/omniscience`. The AA chart shows effort in its label, for example "Claude Haiku 5.5 (High)".
2. Open `https://artificialanalysis.ai/evaluations/omniscience?models=<slug1>%2C<slug2>#aa-omniscience-v11-net-score-chart` in the browser. Several slugs can share one URL. Use the browser skill, and:
   - scroll to the `h3` containing "AA-Omniscience v1.1: Net Score";
   - read each bar's label and model name from the SVG (`svg text` and `svg title`). The two arrays line up in bar order;
   - the labels are integers. If the static HTML has the exact value, use it: the slug's `"omniscience"` number in the embedded JSON. The page's values in `aa.html` can be read with a strict JSON parse of the object that contains the slug.
3. Take the value only for an **exact** model and effort match. If AA lists only a different effort (for example, Max only for Haiku 5.5), or a different version, do not map it. Leave the model out of the map. A model missing from the map is hidden by the score filter, which is the correct outcome.
4. Add the value to `app/data/omniscience-v11.ts` under the repository `name`, keeping the object sorted by name. Note in the PR description that the value is a rounded integer when the chart shows an integer.

Do not change existing AA values during a normal refresh. If an existing value looks wrong, verify it with the same browser procedure and report the discrepancy before editing it.

## Agent board rules

- Field mapping: `model_name` → repository name (slug derivation plus the alias map). `organization` → provider through `ORGANIZATION_METADATA`, which includes lowercase Hugging Face IDs (`zai` → `zhipu`; unknown → `other`). `index_score` → `arenaScore` (rounded; duplicate names keep the highest score). `leaderboard_publish_date` → snapshot date (all category rows must share one date). `cost_per_task_p50` (config `agent`, split `latest`, category `overall`) → `costPerTask` (USD per task, omitted when null). Existing `canonicalId` values are preserved. Separately, the arena.ai board page's Time per task (P50) column, keyed by Arena display name in `scripts/agent-time-p50.json`, → `timePerTask` (minutes, omitted when null/N/A) via `scripts/backfill-agent-time.ts` (see "Time per task" above).
- Gates: at least 20 category rows after deduplication; the payload must be complete (rows present equal `num_rows_total`); every row needs a finite `index_score`.
- Bootstrap: when the registry is missing or has no parseable entries, `--write` generates it, including the snapshot comment and the snapshot-date export. Agent boards can bootstrap. A missing registry for another board stays an error.
- New entries use the provider inferred from the organization and an optional reviewed canonical ID; missing decisions stop the update before writing.
- Refresh: scores, costs, and snapshot date update in place. Models that leave a board are kept and reported as unmatched. Time values are updated separately as described above.
- Agent entries are never deprecated. Never infer `deprecated: true` for a new model.
- Offline input: `--hf-json <path>` takes a saved datasets-server filter response that includes every page. Offline runs skip cost retrieval.

## Safety rules

- Keep dry run as the default. Use `--write` only when the user has requested data changes.
- Round Arena's ratings to the nearest integer. Keep duplicate names at their highest rating.
- Infer providers only from Arena's organization field.
- Stop without writing if the target registry cannot be parsed or the feed lacks credible data.
- Never copy `timePerTask` values between boards, carry over a previous snapshot value for a row not extracted this run, or hand-edit `timePerTask` in a registry. If extraction fails, report the time snapshot as stale (with its date) instead of presenting it as refreshed.

## Resources

- `scripts/update-arena-code-data.mjs`: fetch, parse, compare, and update agent boards atomically (Node.js 18 or newer). Accepts `--hf-json` for offline input.
- `scripts/update-arena-code-data.test.mjs`: offline regression tests. Run with `node --test <skill-dir>/scripts/update-arena-code-data.test.mjs` after changing the updater. Never set `ARENA_UPDATER_HF_FILTER_URL` for a real refresh.
- `references/model-aliases.json`: explicit Arena-name-to-repository-name mappings.
- `references/opencode-go-canonical.json`: reviewed Arena-name-to-canonical-ID decisions (`null` = no known canonical ID).
- `app/data/omniscience-v11.ts` (repository, not the skill): AA-Omniscience v1.1 net scores, updated under the AA-Omniscience step above.
- `scripts/agent-time-p50.json` (repository, not the skill): Time per task (P50, minutes) snapshots per board, regenerated under "Time per task" above; `null` = leaderboard N/A.
- `scripts/backfill-agent-time.ts` (repository, not the skill): applies `scripts/agent-time-p50.json` to both registries (`npx tsx scripts/backfill-agent-time.ts`); its `ALIASES` map holds reviewed display-name drift mappings.
