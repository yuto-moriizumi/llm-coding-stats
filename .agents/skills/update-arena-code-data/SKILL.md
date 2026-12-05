---
name: update-arena-code-data
description: Fetch current Arena Code/WebDev and Text/Chat leaderboard data from arena.ai and update both llm-coding-stats registries by default. Use when asked to refresh, sync, compare, or validate Arena scores; limit to one registry only when the user specifies Code or Chat. The Agent Code and Agent Chat boards are opt-in (Hugging Face mirror); run them only when the user names them.
---

# Update Arena Code and Chat Data

Fetch and update leaderboard scores with the bundled deterministic script. Do not copy scores manually from rendered page text.

Code and Chat use the same update behavior: update existing scores, add newly ranked models after identity/price validation, and autonomously repair incorrect mappings. Only the Arena source and destination registry differ. The agent boards (`agent-code`, `agent-chat`) follow the same repair loop but have their own source and bootstrap rules; see "Agent leaderboards" below.

An invocation without a leaderboard selection (including `$update-arena-code-data` alone) targets **both Code and Chat**. Limit the workflow to one leaderboard only when the user explicitly selects it by name, source URL, or registry path. Run the workflow separately for each selected leaderboard, always passing `--leaderboard code` or `--leaderboard chat`. The helper's legacy no-flag Code default is not the skill's default scope. Never copy Code scores into Chat or report overall completion when only one of the two selected leaderboards has been checked.

## Resolve visibility failures autonomously

The app uses a model's `openrouterSlug` to fetch OpenRouter data. An explicit `openrouterStatus: "pending"` means the model is active in Arena but does not yet have a verified OpenRouter listing; it appears in the pending list rather than the price chart. This is separate from `deprecated`, which marks a historical/retired model hidden by default.

Every dry run and write validates **all listed nondeprecated entries in the resulting registry**, including unchanged and unmatched existing entries, against the OpenRouter catalog. IDs must exist and prompt/completion prices must be finite, nonnegative, and leave at least one positive price after the app's per-million conversion and cent rounding. Entries explicitly marked pending must omit `openrouterSlug`; the updater skips OpenRouter checks for these entries and reports their count separately. The pending list is an intentional state, not a way to bypass a failed or incorrect mapping. A validation failure prevents that script invocation from writing; it is a repair queue for the agent, **not a reason to end the task or immediately ask the user**. Keep the validation gate enabled while resolving the findings.

When a refresh is requested, resolving confirmed bad OpenRouter mappings in the selected registry is part of completing it. Do not request separate approval for each evidence-backed slug repair. For a read-only comparison or validation request, research and propose the repairs without writing them.

For each reported visibility failure:

1. Fetch the current OpenRouter `/api/v1/models` catalog and identify candidates by organization, model family, display name, and version. Check existing reviewed overrides first. Normalize punctuation or strip dates/reasoning suffixes for **candidate discovery only**, not as proof of identity.
2. Inspect the candidate's OpenRouter model page and metadata, the Arena model's linked source, and official provider model/API documentation as needed. Verify that it is the same underlying model/version. A reasoning-effort or harness label may legitimately map to a base API ID; dated releases require evidence that the undated ID serves that release. Do not substitute a different generation, smaller model, batch variant, or latest alias merely because it has a price. Explicit user-selected mappings, including the initial Fable and Qwen overrides, are already identity decisions; still revalidate availability and price.
3. When identity is established, repair existing entries' `openrouterSlug` directly and record exceptional mappings in `references/openrouter-slugs.json` (Arena display name → exact OpenRouter ID) for future additions. Overrides do not silently rewrite existing entries. Preserve Arena names, provider, deprecation flags, and other metadata. Include the supporting source URLs and reasoning in the completion report; catalog existence alone proves availability, not identity.
4. Re-run the dry run after the repair batch. Continue researching and repairing the remaining findings, including pre-existing ones; do not finish with only a blocker count when there are still untried relevant sources. On transient API errors, retry up to two times with short backoff, then try the official model page/endpoint for diagnosis. A saved catalog can support diagnosis but cannot replace live validation before completion.
5. For a newly ranked model whose Arena identity is established but which has no verified priced OpenRouter listing after checking the catalog, candidate pages, and official provider sources, add its Arena display name to `references/openrouter-pending.json`. The updater then adds it with `openrouterStatus: "pending"` and no slug. Never use this state for a model with a broken slug, an unverified identity, or merely inconvenient pricing. When a priced OpenRouter entry becomes verifiable, add/confirm its slug override and remove its name from the pending list; the updater will then validate it normally.
6. When all listed entries pass validation, apply the score update, rerun live validation, and run the repository checks. If a new failure appears, return to the repair loop. The deterministic script checks and writes; the agent performs evidence-based identity research and repairs.

Escalate only after the catalog, candidate model pages, and relevant official sources have been checked and no verified priced mapping can be established, sources conflict, or the API remains unavailable after bounded retries. Report the exact unresolved models, candidates and evidence examined, repairs already made, and the remaining decision. Do not spin on unchanged evidence or claim a successful refresh. Never fabricate prices, delete models, mark them deprecated, disable validation, or alter application pricing/UI behavior just to pass the gate. Such changes require a separate user decision.

## Workflow

1. Locate the repository root and select both leaderboards unless the user explicitly limits the request:
   - `code` reads `/leaderboard/code/webdev` and targets `app/data/llm-models.ts`. The aggregate `/leaderboard/code` view currently renders an empty shell; WebDev carries the same model set (including the Codex-harness variants) and is the data source.
   - `chat` reads `/leaderboard/text` Overall scores and targets `app/data/chat-models.ts`.
2. Confirm the target registry contains entries with `name` and `arenaScore`, then run a dry run first:

   ```bash
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard code
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard chat
   ```

3. Review score changes and every proposed new model. Treat these conditions as blockers before writing:
   - zero parsed leaderboard rows;
   - fewer than 20 matched repository models;
   - an incorrect organization-to-provider mapping or OpenRouter slug inference;
   - unexpected aliases or multiple source names mapping to one target;
   - a large score movement that appears inconsistent with the current leaderboard.
   - any chart visibility finding for a listed model: enter the autonomous repair loop above, then retry rather than ending the task.
4. In both `code` and `chat` modes, add every Arena model absent from the selected registry after its provider and identity are verified. If it has no priced OpenRouter listing after the research in step 5 above, record it in `references/openrouter-pending.json`; do not skip it or invent a slug/price.
5. Arena now publishes human-friendly `modelDisplayName` values ("Claude Opus 4.6 (High)") while the registries keep slug-style names; the updater matches them by normalized comparison (punctuation, casing, dots and qualifier order). If an Arena rename still does not resolve, update `references/model-aliases.json`, then rerun the dry run. Map Arena's current `modelDisplayName` to the repository's existing `name`. Remove aliases once the registry uses Arena's current name. Do not use aliases to merge genuinely different model variants. New additions get a slug-style repository name derived from the display name.
6. Apply the update only after the dry run is credible:

   ```bash
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard code --write
   node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard chat --write
   ```

7. Inspect the diff. Confirm existing entries changed only in `arenaScore` (plus evidence-backed slug corrections/status transitions), new entries contain verified metadata, pending entries have no slug, and model order remains descending by score. Rerun the dry run against live OpenRouter data after writing; resolve new availability findings through the same repair loop. When a running app is available, also check the new and repaired models in the default Code/Chat view, including the OpenRouter-pending list. The price gate does not guarantee future API availability, deployment freshness, or visibility under user-selected filters.
8. Run repository checks, preferring documented commands. For this repository run:

   ```bash
   npm run typecheck
   npm run lint
   ```

9. For each selected leaderboard, report the date/vote cutoff when available, parsed row count, matched count, changed count, added models and verified mappings, unmatched repository models, chart visibility counts/blockers, and verification results. If either leaderboard remains unresolved, report partial completion and its exact outstanding findings. Distinguish catalog validation from actual browser verification.

## Agent leaderboards (Hugging Face source)

`agent-code` and `agent-chat` cover Arena's agent boards. They are opt-in: run them only when the user names them, and never fold them into the default Code/Chat scope.

- `agent-code` → `app/data/agent-code-models.ts` (exports `AGENT_CODE_MODELS` and `AGENT_CODE_SNAPSHOT_DATE`; header `Agent Coding Index snapshot`).
- `agent-chat` → `app/data/agent-chat-models.ts` (exports `AGENT_CHAT_MODELS` and `AGENT_CHAT_SNAPSHOT_DATE`; header `Agent Chat Index snapshot`).
- Reference pages are `https://arena.ai/leaderboard/agent/code` and `https://arena.ai/leaderboard/agent/chat`. Do not fetch them: arena.ai blocks automated access and its terms forbid scraping.
- Data source: the Hugging Face dataset `lmarena-ai/leaderboard-dataset` (config `agent_capability`, split `latest`), read through `https://datasets-server.huggingface.co/filter`, filtered to `category` `code` or `chat`, and paged 100 rows at a time until `num_rows_total` is reached.
- License and attribution: the dataset is CC-BY-4.0. Keep attribution when republishing the scores, for example: "Agent leaderboard scores © Arena (lmarena-ai), via the lmarena-ai/leaderboard-dataset Hugging Face dataset, CC-BY-4.0. Filtered and mapped for this app."
- Field mapping: `model_name` → repository name (the usual slug derivation, plus the alias map); `organization` → provider through `ORGANIZATION_METADATA`, which includes lowercase Hugging Face IDs (`zai` → `zhipu`; unknown → `other`); `index_score` → `arenaScore` (rounded; duplicate names keep the highest score); `leaderboard_publish_date` → snapshot date (every category row must share one date); `cost_per_task_p50` (config `agent`, split `latest`, category `overall`) → `costPerTask` (USD/task p50, omitted when null). Existing `canonicalId` values are preserved across rewrites.
- Gates: at least 20 category rows after deduplication; a complete payload (rows present equal `num_rows_total`); every row has a finite `index_score`.
- Bootstrap: when the registry is missing or has no parseable entries, `--write` generates it with the import, the snapshot comment, the sorted entries, and the snapshot-date export. Code and Chat never bootstrap, so a missing Code/Chat registry remains an error.
- Listing for new entries: the reviewed `references/openrouter-pending.json` is authoritative and keeps the name pending even when registry evidence has a slug. Otherwise, reviewed `references/openrouter-slugs.json` entries and registry matches from `app/data/llm-models.ts` and `app/data/chat-models.ts` (matched by `comparisonKey()`) must agree, and disagreement becomes pending. With no evidence, namespace inference is used. Registry matches supply slugs only: a source `deprecated` flag (retired from that board; unrelated to OpenRouter listing status) is never copied. Every slug must pass the live catalog/price gate. A slug that fails is never written; the entry is written as `openrouterStatus: "pending"` without a slug and reported as a finding rather than blocking the run.
- Refresh: scores and the snapshot comment/date update in place. Existing listings are not re-resolved automatically, so a pending entry stays pending until it is repaired on evidence: edit that entry's `openrouterSlug` or status directly, or, when many listings change, move the registry aside so bootstrap regenerates it and review the diff (only listing transitions may appear; scores, names, and order must not change). Models that leave the board are kept and reported as unmatched, as in Code/Chat. The final visibility gate still blocks an existing listed entry that no longer validates.
- Offline input: `--hf-json <path>` takes a saved datasets-server filter response that includes every page. `--html`, `--url`, and `--deprecated-models` do not apply to agent boards, and new agent entries are never deprecated.

Commands:

```bash
node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-code
node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-chat
node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-code --write
node <skill-dir>/scripts/update-arena-code-data.mjs --repo <repo-root> --leaderboard agent-chat --write
```

Resolve pending or blocked agent findings with the same repair loop as Code/Chat: record verified mappings in `references/openrouter-slugs.json` or pending names in `references/openrouter-pending.json`. Never write a guessed slug.

## Safety rules

- For offline tests, supply both `--html <path>` and `--openrouter-json <path>` (a saved `/api/v1/models` response). `--html` alone still queries live OpenRouter. Offline results are not evidence of current production availability; use live validation before shipping. For agent boards, supply `--hf-json <path>` and `--openrouter-json <path>`.
- Keep dry run as the default. Use `--write` only when the user requested data changes.
- Round Arena's floating rating to the nearest displayed integer.
- Keep duplicate display names at their highest rating, matching the repository's prior extractor behavior.
- Add every newly ranked Arena model in either mode after validation. Preserve existing metadata and deprecated flags identically in Code and Chat.
- Infer provider only from Arena's organization field. Namespace rules produce candidate slugs only; review identity and pass the catalog/price gate before writing.
- Never infer `deprecated: true` for a new model.
- Use `openrouterStatus: "pending"`, not `deprecated`, for active models without a verified OpenRouter listing. Keep the pending names in `references/openrouter-pending.json` and omit their `openrouterSlug`.
- Stop without writing if the target registry cannot be parsed or if the fetched page lacks credible leaderboard data.
- Agent boards never scrape arena.ai. Their rows come from the CC-BY-4.0 Hugging Face mirror, and their registries hold only that category's models.
- Agent entries are never deprecated. A listing that fails validation becomes `openrouterStatus: "pending"` with no slug, never a guessed slug.

## Resources

- `scripts/update-arena-code-data.mjs`: select Code, Chat, or an agent board (`agent-code`, `agent-chat`), fetch, parse, compare, and update scores atomically with Node.js 18 or newer. Agent boards bootstrap missing registries and accept `--hf-json` for offline input.
- `references/model-aliases.json`: explicit Arena-name-to-repository-name compatibility mappings.
- `references/openrouter-slugs.json`: reviewed Arena-name-to-OpenRouter-ID exceptions for new entries; separate from model-name aliases.
- `references/openrouter-pending.json`: reviewed Arena display names for active models awaiting a verified OpenRouter listing.
- `scripts/update-arena-code-data.test.mjs`: offline CLI regression tests; run with `node --test <skill-dir>/scripts/update-arena-code-data.test.mjs` after changing the updater. It covers Code, Chat, and both agent boards. Paging is tested against a local server through the test-only `ARENA_UPDATER_HF_FILTER_URL` override; never set it for a real refresh.
