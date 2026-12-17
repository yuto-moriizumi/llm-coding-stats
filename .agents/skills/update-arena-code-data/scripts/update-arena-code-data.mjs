#!/usr/bin/env node

import { readFile, rename, mkdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

// Agent boards read Arena's CC-BY-4.0 Hugging Face mirror (lmarena-ai/leaderboard-dataset) for
// scores and costs. Time per task (P50) is read from the arena.ai board pages into
// scripts/agent-time-p50.json (see SKILL.md "Time per task"); the URLs below are reference
// links for the boards. Code and Chat leaderboards were retired in #160.
const LEADERBOARDS = {
  "agent-code": {
    url: "https://arena.ai/leaderboard/agent/code",
    target: "app/data/agent-code-models.ts",
    source: "huggingface",
    category: "code",
    // Missing or entry-less registries are generated.
    bootstrap: true,
    exportName: "AGENT_CODE_MODELS",
    snapshot: { label: "Agent Coding Index snapshot", dateExport: "AGENT_CODE_SNAPSHOT_DATE" },
    reuseRegistries: ["app/data/llm-models.ts", "app/data/chat-models.ts"],  // retired Code/Chat registries; skipped when absent
  },
  "agent-chat": {
    url: "https://arena.ai/leaderboard/agent/chat",
    target: "app/data/agent-chat-models.ts",
    source: "huggingface",
    category: "chat",
    bootstrap: true,
    exportName: "AGENT_CHAT_MODELS",
    snapshot: { label: "Agent Chat Index snapshot", dateExport: "AGENT_CHAT_SNAPSHOT_DATE" },
    reuseRegistries: ["app/data/llm-models.ts", "app/data/chat-models.ts"],  // retired Code/Chat registries; skipped when absent
  },
};
const MIN_CREDIBLE_ROWS = 20;
const HF_FILTER_URL = "https://datasets-server.huggingface.co/filter";
const HF_DATASET = { dataset: "lmarena-ai/leaderboard-dataset", config: "agent_capability", split: "latest" };
const HF_AGENT_DATASET = { dataset: "lmarena-ai/leaderboard-dataset", config: "agent", split: "latest" };
const HF_PAGE_LENGTH = 100;
const HF_MAX_ROWS = 1_000;
const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LEADERBOARD_ROW = /\\"rank\\":(?<rank>\d+),\\"rankUpper\\":(?:\d+|null),\\"rankLower\\":(?:\d+|null),\\"modelKey\\":\\"(?<key>.*?)\\",\\"modelDisplayName\\":\\"(?<name>.*?)\\",\\"rating\\":(?<rating>\d+(?:\.\d+)?)[^}]*?\\"modelOrganization\\":\\"(?<organization>.*?)\\"/g;
const MODEL_ENTRY = /(?<prefix>\{\s*name:\s*"(?<name>(?:\\.|[^"\\])*)"[^\n{}]*?arenaScore:\s*)(?<score>\d+)(?<suffix>[^\n{}]*\})/g;
const VOTE_CUTOFF = /\\"voteCutoffISOString\\":\\"([^"\\]+)\\"/;
const TOTAL_VOTES = /\\"totalVotes\\":(\d+)/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function usage() {
  return `Usage: node update-arena-code-data.mjs [options]

Options:
  --repo <path>       Repository root (default: current directory)
  --leaderboard <key> Leaderboard to update: agent-code or agent-chat (default: agent-code)
  --hf-json <path>    Read a saved Hugging Face datasets-server filter response instead of fetching (agent-code/agent-chat only)
  --target <path>     Registry file (default: the selected leaderboard's registry)
  --aliases <path>    JSON alias map
  --openrouter-json <path>  Saved OpenRouter /api/v1/models response (offline)
  --slug-overrides <path>  Reviewed Arena-name-to-OpenRouter-ID JSON map
  --openrouter-pending <path>  Reviewed Arena names awaiting an OpenRouter listing
  --go-canonical <path>  Reviewed Arena-name-to-canonical-ID map (null = no known canonical ID)
  --write             Apply changes; otherwise perform a dry run
  --help              Show this help`;
}

function parseArgs(argv) {
  const options = { repo: process.cwd(), leaderboard: "agent-code", hfJson: undefined, target: undefined, aliases: resolve(SKILL_DIR, "references/model-aliases.json"), slugOverrides: resolve(SKILL_DIR, "references/openrouter-slugs.json"), openrouterPending: resolve(SKILL_DIR, "references/openrouter-pending.json"), goCanonical: resolve(SKILL_DIR, "references/opencode-go-canonical.json"), write: false };
  const valueOptions = new Map([["--repo", "repo"], ["--leaderboard", "leaderboard"], ["--hf-json", "hfJson"], ["--target", "target"], ["--aliases", "aliases"], ["--openrouter-json", "openrouterJson"], ["--slug-overrides", "slugOverrides"], ["--openrouter-pending", "openrouterPending"], ["--go-canonical", "goCanonical"]]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help") { console.log(usage()); process.exit(0); }
    if (argument === "--write") { options.write = true; continue; }
    const key = valueOptions.get(argument);
    if (!key) throw new Error(`Unknown argument: ${argument}\n${usage()}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${argument}`);
    options[key] = value;
    index += 1;
  }
  if (options.leaderboard === "code" || options.leaderboard === "chat") throw new Error(`The ${options.leaderboard} leaderboard was retired (its registry was removed in #160). Use agent-code or agent-chat.`);
  if (!Object.hasOwn(LEADERBOARDS, options.leaderboard)) throw new Error(`Invalid leaderboard: ${options.leaderboard}. Expected one of: ${Object.keys(LEADERBOARDS).join(", ")}.`);
  return options;
}

function decodeJsonString(value) { return JSON.parse(`"${value}"`); }

// Arena publishes human-friendly display names now ("Claude Opus 4.6 (High)"),
// while the registries keep stable slug-style names ("claude-opus-4-6-high").
// Comparison keys ignore punctuation and casing; repository names keep version dots.
function comparisonKey(value) {
  return value.toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[()]/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function tokenKey(value) {
  return comparisonKey(value).split("-").filter(Boolean).sort().join("-");
}

function repositoryName(value) {
  return value.toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[()]/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

async function fetchHtml(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(url, { headers: { accept: "text/html,application/xhtml+xml", "user-agent": "Mozilla/5.0 (compatible; Codex Arena data updater)" }, redirect: "follow", signal: controller.signal });
    if (!response.ok) throw new Error(`Arena returned HTTP ${response.status}`);
    return await response.text();
  } finally { clearTimeout(timeout); }
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; Codex Arena data updater)" }, redirect: "follow", signal: controller.signal });
    if (!response.ok) throw new Error(`Hugging Face datasets server returned HTTP ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timeout); }
}

function parseLeaderboard(source) {
  const models = new Map();
  for (const match of source.matchAll(LEADERBOARD_ROW)) {
    const name = decodeJsonString(match.groups.name);
    const candidate = { name, organization: decodeJsonString(match.groups.organization), rating: Number(match.groups.rating), rank: Number(match.groups.rank) };
    const current = models.get(name);
    if (!current || candidate.rating > current.rating) models.set(name, candidate);
  }
  if (models.size < MIN_CREDIBLE_ROWS) throw new Error(`Parsed only ${models.size} leaderboard rows; expected at least ${MIN_CREDIBLE_ROWS}. Arena's page structure may have changed.`);
  return models;
}

// Hugging Face agent rows carry lowercase organization IDs (e.g. "zai", "thinky"); Arena HTML uses display names.
const ORGANIZATION_METADATA = new Map([
  ["Alibaba", { provider: "alibaba", slugPrefix: "qwen" }],
  ["Anthropic", { provider: "anthropic", slugPrefix: "anthropic" }],
  ["Arcee AI", { provider: "arcee", slugPrefix: "arcee-ai" }],
  ["ByteDance", { provider: "bytedance", slugPrefix: "bytedance" }],
  ["Bytedance", { provider: "bytedance", slugPrefix: "bytedance-seed" }],
  ["Cohere", { provider: "cohere", slugPrefix: "cohere" }],
  ["DeepSeek", { provider: "deepseek", slugPrefix: "deepseek" }],
  ["Google", { provider: "google", slugPrefix: "google" }],
  ["IBM", { provider: "ibm", slugPrefix: "ibm-granite" }],
  ["Inception", { provider: "inception", slugPrefix: "inception" }],
  ["Inception AI", { provider: "inception", slugPrefix: "inception" }],
  ["Kuaishou", { provider: "kwai", slugPrefix: "kwai" }],
  ["Meta", { provider: "meta", slugPrefix: "meta-llama" }],
  ["MiniMax", { provider: "minimax", slugPrefix: "minimax" }],
  ["Mistral", { provider: "mistral", slugPrefix: "mistralai" }],
  ["Moonshot AI", { provider: "moonshot", slugPrefix: "moonshotai" }],
  ["Moonshot", { provider: "moonshot", slugPrefix: "moonshotai" }],
  ["OpenAI", { provider: "openai", slugPrefix: "openai" }],
  ["Poolside", { provider: "poolside", slugPrefix: "poolside" }],
  ["Tencent", { provider: "tencent", slugPrefix: "tencent" }],
  ["xAI", { provider: "xai", slugPrefix: "x-ai" }],
  ["SpaceXAI", { provider: "xai", slugPrefix: "x-ai" }],
  ["Xiaomi", { provider: "xiaomi", slugPrefix: "xiaomi" }],
  ["Zhipu AI", { provider: "zhipu", slugPrefix: "z-ai" }],
  ["Z.ai", { provider: "zhipu", slugPrefix: "z-ai" }],
  ["Amazon", { provider: "other", slugPrefix: "amazon" }],
  ["Baidu", { provider: "other", slugPrefix: "baidu" }],
  ["Nvidia", { provider: "other", slugPrefix: "nvidia" }],
  ["Microsoft", { provider: "other", slugPrefix: "microsoft" }],
  ["Ai2", { provider: "other", slugPrefix: "allenai" }],
  ["StepFun", { provider: "other", slugPrefix: "stepfun" }],
  ["Upstage", { provider: "other", slugPrefix: "upstage" }],
  ["Meituan", { provider: "other", slugPrefix: "meituan" }],
  ["Ant Group", { provider: "other", slugPrefix: "inclusionai" }],
  ["Thinky", { provider: "other", slugPrefix: "thinkingmachines" }],
  ["anthropic", { provider: "anthropic", slugPrefix: "anthropic" }],
  ["openai", { provider: "openai", slugPrefix: "openai" }],
  ["google", { provider: "google", slugPrefix: "google" }],
  ["meta", { provider: "meta", slugPrefix: "meta-llama" }],
  ["alibaba", { provider: "alibaba", slugPrefix: "qwen" }],
  ["mistral", { provider: "mistral", slugPrefix: "mistralai" }],
  ["deepseek", { provider: "deepseek", slugPrefix: "deepseek" }],
  ["minimax", { provider: "minimax", slugPrefix: "minimax" }],
  ["xiaomi", { provider: "xiaomi", slugPrefix: "xiaomi" }],
  ["tencent", { provider: "tencent", slugPrefix: "tencent" }],
  ["moonshot", { provider: "moonshot", slugPrefix: "moonshotai" }],
  ["xai", { provider: "xai", slugPrefix: "x-ai" }],
  ["zai", { provider: "zhipu", slugPrefix: "z-ai" }],
  ["amazon", { provider: "other", slugPrefix: "amazon" }],
  ["nvidia", { provider: "other", slugPrefix: "nvidia" }],
  ["upstage", { provider: "other", slugPrefix: "upstage" }],
  ["stepfun", { provider: "other", slugPrefix: "stepfun" }],
  ["thinky", { provider: "other", slugPrefix: "thinkingmachines" }],
  ["reflection", { provider: "other", slugPrefix: "reflection" }],
]);

function organizationMetadata(model) {
  const known = ORGANIZATION_METADATA.get(model.organization);
  return { provider: known?.provider ?? "other", slugPrefix: known?.slugPrefix ?? "other" };
}

// Namespace rules produce candidate slugs only; callers must validate them against the live catalog.
function namespaceSlug(model, name) {
  const { provider, slugPrefix } = organizationMetadata(model);
  let slugName = name;
  if (provider === "google" && /^gemini-/.test(slugName)) slugName = slugName.replace(/-(?:high|medium|low)$/, "");
  return `${slugPrefix}/${slugName}`;
}

function inferredMetadata(model, slugOverrides, name) {
  return { provider: organizationMetadata(model).provider, openrouterSlug: slugOverrides[model.name] ?? namespaceSlug(model, name) };
}

async function loadAliases(path) {
  const data = JSON.parse(await readFile(path, "utf8"));
  if (!data || Array.isArray(data) || typeof data !== "object" || Object.entries(data).some(([key, value]) => typeof key !== "string" || typeof value !== "string")) throw new Error(`Aliases must be a JSON string-to-string object: ${path}`);
  return data;
}

function parseRegistryEntries(source) {
  return [...source.matchAll(MODEL_ENTRY)].map((match) => {
    const slug = match[0].match(/\bopenrouterSlug:\s*"((?:\\.|[^"\\])*)"/);
    return {
      name: decodeJsonString(match.groups.name),
      score: Number(match.groups.score),
      deprecated: /\bdeprecated:\s*true\b/.test(match[0]),
      pending: /\bopenrouterStatus:\s*"pending"/.test(match[0]),
      slug: slug ? decodeJsonString(slug[1]) : undefined,
    };
  });
}

function parseRegistry(source) {
  const registry = new Map();
  for (const entry of parseRegistryEntries(source)) registry.set(entry.name, entry.score);
  return registry;
}

function updateSource(source, scores, costs = new Map()) {
  const changes = [];
  const updated = source.replace(MODEL_ENTRY, (...arguments_) => {
    const match = arguments_[0];
    const groups = arguments_.at(-1);
    const name = decodeJsonString(groups.name);
    const oldScore = Number(groups.score);
    const newScore = scores.get(name) ?? oldScore;
    if (newScore !== oldScore) changes.push({ name, oldScore, newScore });
    let entry = match.replace(/(arenaScore:\s*)\d+/, (_match, prefix) => `${prefix}${newScore}`);
    if (costs.has(name)) entry = applyCostField(entry, costs.get(name));
    return entry;
  });
  return { updated, changes };
}

// Sets or removes costPerTask without disturbing other fields (including canonicalId).
function applyCostField(entry, value) {
  const existing = /\bcostPerTask:\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(entry);
  if (value === null || value === undefined) {
    return existing ? entry.replace(/\s*,\s*costPerTask:\s*[^,}\s]+/, "") : entry;
  }
  const field = `costPerTask: ${JSON.stringify(value)}`;
  if (existing) return entry.slice(0, existing.index) + field + entry.slice(existing.index + existing[0].length);
  return entry.replace(/\s*\}$/, (closing) => `, ${field}${closing}`);
}

// Each resolver returns { provider, openrouterSlug } or { provider, openrouterStatus: "pending" },
// with optional listingSource/note (agent boards) and deprecated (Code/Chat explicit list).
function addModels(source, additions, aliases, resolveListing, costs = new Map()) {
  let updated = source;
  const added = [];
  const addedNames = new Set();
  for (const model of [...additions].sort((left, right) => right.arenaScore - left.arenaScore)) {
    const name = aliases[model.name] ?? repositoryName(model.name);
    if (addedNames.has(name)) throw new Error(`Multiple Arena models resolve to new repository model ${JSON.stringify(name)}`);
    addedNames.add(name);
    const { provider, openrouterSlug, openrouterStatus, deprecated = false, listingSource, note, canonicalId, canonicalSource } = resolveListing(model, name);
    const openrouterFields = openrouterStatus === "pending" ? ' openrouterStatus: "pending"' : ` openrouterSlug: ${JSON.stringify(openrouterSlug)}`;
    const canonicalField = canonicalId ? `, canonicalId: ${JSON.stringify(canonicalId)}` : "";
    const cost = costs.get(model.name);
    const costField = typeof cost === "number" ? `, costPerTask: ${JSON.stringify(cost)}` : "";
    const line = `  { name: ${JSON.stringify(name)}, provider: ${JSON.stringify(provider)}, arenaScore: ${model.arenaScore},${deprecated ? " deprecated: true," : ""}${openrouterFields}${canonicalField}${costField} },\n`;
    const entries = [...updated.matchAll(MODEL_ENTRY)];
    const insertion = entries.find((entry) => Number(entry.groups.score) < model.arenaScore);
    const index = insertion ? updated.lastIndexOf("\n", insertion.index) + 1 : updated.lastIndexOf("];\n");
    if (index < 0) throw new Error("Could not locate the registry array terminator");
    updated = `${updated.slice(0, index)}${line}${updated.slice(index)}`;
    added.push({ ...model, arenaName: model.name, name, provider, openrouterSlug: openrouterStatus === "pending" ? undefined : openrouterSlug, openrouterStatus, deprecated, listingSource, note, canonicalId, canonicalSource });
  }
  return { updated, added };
}

// Reorder whole entry lines so score changes cannot leave the registry unsorted.
// Stable sorting preserves the previous order when scores tie.
function sortModels(source) {
  const lines = source.split("\n");
  const entryLines = lines.filter((line) => [...line.matchAll(MODEL_ENTRY)].length);
  entryLines.sort((left, right) => Number([...right.matchAll(MODEL_ENTRY)][0].groups.score) - Number([...left.matchAll(MODEL_ENTRY)][0].groups.score));
  let index = 0;
  return lines.map((line) => [...line.matchAll(MODEL_ENTRY)].length ? entryLines[index++] : line).join("\n");
}

async function loadDeprecatedModels(path) {
  if (!path) return new Set();
  const names = JSON.parse(await readFile(resolve(path), "utf8"));
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !name) || new Set(names).size !== names.length) {
    throw new Error("Deprecated models must be a JSON array of unique nonempty model names");
  }
  return new Set(names);
}

async function loadPendingOpenRouterModels(path) {
  const names = JSON.parse(await readFile(resolve(path), "utf8"));
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !name) || new Set(names).size !== names.length) {
    throw new Error("OpenRouter-pending models must be an array of unique nonempty Arena display names");
  }
  return new Set(names);
}

async function loadGoCanonicalModels(path) {
  if (!path) return {};
  const data = JSON.parse(await readFile(resolve(path), "utf8"));
  if (!data || Array.isArray(data) || typeof data !== "object" || Object.entries(data).some(([key, value]) => typeof key !== "string" || !key || (typeof value !== "string" && value !== null) || value === "")) {
    throw new Error(`Canonical IDs must be a JSON object of Arena display names to canonical IDs or null: ${path}`);
  }
  return data;
}

function metadata(source) {
  const cutoff = source.match(VOTE_CUTOFF)?.[1];
  const votes = source.match(TOTAL_VOTES)?.[1];
  return { cutoff: cutoff ? decodeJsonString(cutoff) : undefined, votes: votes ? Number(votes) : undefined };
}

function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function snapshotPatterns(snapshot) {
  return {
    label: new RegExp(`(${escapeRegExp(snapshot.label)}: )\\d{4}-\\d{2}-\\d{2}`),
    dateExport: snapshot.dateExport ? new RegExp(`(export const ${snapshot.dateExport}\\s*=\\s*")\\d{4}-\\d{2}-\\d{2}(")`) : undefined,
  };
}

// Refreshes the snapshot comment and, for agent registries, the exported snapshot-date constant.
function updateSnapshotDate(source, snapshot, date) {
  const patterns = snapshotPatterns(snapshot);
  // Replacer functions keep the date out of replacement-pattern parsing (a "$1" directly before digits is ambiguous).
  let updated = source.replace(patterns.label, (_match, prefix) => `${prefix}${date}`);
  if (patterns.dateExport) updated = updated.replace(patterns.dateExport, (_match, prefix, suffix) => `${prefix}${date}${suffix}`);
  return updated;
}

function hasSnapshotMarkers(source, snapshot) {
  const patterns = snapshotPatterns(snapshot);
  return patterns.label.test(source) && (!patterns.dateExport || patterns.dateExport.test(source));
}

// Bootstrap skeleton for a missing or entry-less agent registry; addModels and sortModels fill it.
function registrySkeleton(board, snapshotDate) {
  return [
    'import type { LLMModelDefinition } from "./llm-definitions";',
    "",
    `/** ${board.snapshot.label}: ${snapshotDate}. */`,
    `export const ${board.exportName}: LLMModelDefinition[] = [`,
    "];",
    `export const ${board.snapshot.dateExport} = "${snapshotDate}";`,
    "",
  ].join("\n");
}

async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = resolve(dirname(path), `.${randomUUID()}.tmp`);
  try { await writeFile(temporary, content, "utf8"); await rename(temporary, path); }
  catch (error) { await unlink(temporary).catch(() => {}); throw error; }
}

async function loadOpenRouterCatalog(path) {
  let data;
  if (path) {
    data = JSON.parse(await readFile(resolve(path), "utf8"));
  } else {
    const response = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`OpenRouter returned HTTP ${response.status}; cannot verify chart visibility`);
    data = await response.json();
  }
  if (!Array.isArray(data?.data) || data.data.length === 0) throw new Error("Invalid or empty OpenRouter catalog; cannot verify chart visibility");
  const catalog = new Map();
  for (const model of data.data) {
    const slug = model?.id ?? model?.slug;
    if (typeof slug !== "string" || !slug || catalog.has(slug)) throw new Error("Invalid or duplicate OpenRouter model ID");
    catalog.set(slug, model);
  }
  return catalog;
}

// Returns why a slug cannot be charted (missing ID or unusable prices), or undefined when it can.
function listingBlocker(slug, catalog) {
  const model = catalog.get(slug);
  if (!model) return "ID missing from OpenRouter catalog";
  const values = [model.pricing?.prompt, model.pricing?.completion];
  const prices = values.map((value) => typeof value === "string" && value.trim() ? Number(value) : NaN);
  // Match fetchPricingMap's per-million conversion and cent rounding,
  // then ParetoChart's positive-price filter. Reject invalid prices too.
  const rounded = prices.map((price) => Math.round(price * 1_000_000 * 100) / 100);
  if (prices.some((price) => !Number.isFinite(price) || price < 0) || rounded.some((price) => !Number.isFinite(price))) return "invalid or missing prompt/completion pricing";
  if (!rounded.some((price) => price > 0)) return "both displayed prices round to zero; chart would hide this model";
  return undefined;
}

function checkVisibility(source, catalog) {
  const blockers = [];
  let visible = 0;
  let deprecated = 0;
  let pending = 0;
  for (const match of source.matchAll(MODEL_ENTRY)) {
    const name = decodeJsonString(match.groups.name);
    const isDeprecated = /\bdeprecated:\s*true\b/.test(match[0]);
    const isPending = /\bopenrouterStatus:\s*"pending"/.test(match[0]);
    if (isDeprecated && isPending) {
      blockers.push(`${name}: cannot be both deprecated and OpenRouter-pending`);
      continue;
    }
    // Deprecated entries are intentionally hidden by the default chart filter.
    if (isDeprecated) { deprecated += 1; continue; }
    const slugMatch = match[0].match(/\bopenrouterSlug:\s*"((?:\\.|[^"\\])*)"/);
    const slug = slugMatch ? decodeJsonString(slugMatch[1]) : undefined;
    if (isPending) {
      if (slug) blockers.push(`${name} [${slug}]: pending OpenRouter models must not have a slug`);
      else pending += 1;
      continue;
    }
    const reason = listingBlocker(slug, catalog);
    if (reason) blockers.push(`${name} [${slug ?? "no slug"}]: ${reason}`);
    else visible += 1;
  }
  console.log(`Chart visibility: ${visible} priced, ${deprecated} intentionally deprecated, ${pending} OpenRouter-pending, ${blockers.length} blocked`);
  for (const blocker of blockers) console.log(`  BLOCKED: ${blocker}`);
  if (blockers.length) throw new Error("Chart visibility validation failed; this invocation wrote no registry. Agent: follow SKILL.md's autonomous repair loop: research exact identities in OpenRouter/provider sources, repair verified slug mappings, and rerun until resolved. Escalate only after exhausting relevant evidence; do not hide unresolved models or invent prices.");
}

// Code/Chat resolution: reviewed overrides, else namespace inference; the pending list marks listings as pending.
function htmlListingResolver({ slugOverrides, pendingOpenRouterModels, deprecatedModels }) {
  return (model, name) => {
    const pendingOpenRouter = pendingOpenRouterModels.has(model.name);
    if (pendingOpenRouter && slugOverrides[model.name]) throw new Error(`${model.name} cannot be both OpenRouter-pending and have a reviewed slug override`);
    const { provider, openrouterSlug } = inferredMetadata(model, slugOverrides, name);
    const deprecated = deprecatedModels.has(name);
    if (pendingOpenRouter && deprecated) throw new Error(`${model.name} cannot be both OpenRouter-pending and deprecated`);
    return { provider, openrouterSlug, openrouterStatus: pendingOpenRouter ? "pending" : undefined, deprecated };
  };
}

// Agent resolution. The reviewed pending list is authoritative: a listed name stays pending even when
// registry evidence has a slug. Otherwise reviewed overrides and code/chat registry entries matched by
// comparisonKey() must agree, and any disagreement is pending. With no evidence, namespace inference is
// used. Every slug must pass the live catalog/price check, or the entry is written as OpenRouter-pending
// without a slug. Registry evidence supplies slugs only: source deprecated flags are never copied, and
// agent entries are never deprecated. Canonical IDs come only from the reviewed go-canonical map:
// a string is attached as the verified stable identity, an explicit null means no known canonical ID
// was found, and a missing decision fails the run for priced entries. Pending entries never carry one:
// identity is unverified until they gain a listing. Whether the plan currently serves the model is
// volatile and judged at runtime by the app filter, never recorded here.
function agentListingResolver({ catalog, reuseIndex, slugOverrides, pendingOpenRouterModels, goCanonicalModels }) {
  const pendingResult = (provider, note) => ({ provider, openrouterStatus: "pending", listingSource: "pending", note, deprecated: false });
  return (model, name) => {
    const { provider } = organizationMetadata(model);
    const evidence = [];
    if (slugOverrides[model.name]) evidence.push({ kind: "override", slug: slugOverrides[model.name], label: "reviewed openrouter-slugs.json" });
    for (const entry of reuseIndex.get(comparisonKey(name)) ?? []) {
      const label = `${entry.registry} ${JSON.stringify(entry.name)}`;
      evidence.push(entry.pending ? { kind: "pending", label: `${label} (pending)` } : { kind: "reused", slug: entry.slug, label });
    }
    const describe = (item) => `${item.label} => ${item.kind === "pending" ? "pending" : item.slug}`;
    if (pendingOpenRouterModels.has(model.name)) {
      const superseded = evidence.filter((item) => item.kind !== "pending").map(describe);
      return pendingResult(provider, `reviewed openrouter-pending.json${superseded.length ? ` (takes precedence over registry evidence: ${superseded.join("; ")})` : ""}`);
    }
    const distinct = new Map();
    for (const item of evidence) {
      const key = item.kind === "pending" ? "pending" : `slug ${item.slug}`;
      if (!distinct.has(key)) distinct.set(key, item);
    }
    if (distinct.size > 1) return pendingResult(provider, `conflicting listing evidence: ${evidence.map(describe).join("; ")}`);
    const [item] = distinct.values();
    if (item?.kind === "pending") return pendingResult(provider, item.label);
    const slug = item ? item.slug : namespaceSlug(model, name);
    const listingSource = item?.kind === "override" ? "reviewed override" : item ? "reused" : "inferred";
    const basis = item ? item.label : "namespace inference";
    const blocker = listingBlocker(slug, catalog);
    if (blocker) return pendingResult(provider, `${basis} gives ${slug}, which fails validation: ${blocker}`);
    const canonicalDecision = Object.hasOwn(goCanonicalModels, model.name) ? goCanonicalModels[model.name] : undefined;
    return {
      provider, openrouterSlug: slug, listingSource, note: basis, deprecated: false,
      canonicalId: typeof canonicalDecision === "string" ? canonicalDecision : undefined,
      canonicalSource: canonicalDecision === undefined ? undefined : canonicalDecision === null ? "reviewed absent" : "reviewed mapping",
    };
  };
}

async function loadReuseIndex(repo, paths) {
  const index = new Map();
  const notes = [];
  for (const path of paths) {
    let source;
    try { source = await readFile(resolve(repo, path), "utf8"); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      notes.push(`reuse registry missing, skipped: ${path}`);
      continue;
    }
    for (const entry of parseRegistryEntries(source)) {
      const key = comparisonKey(entry.name);
      index.set(key, [...(index.get(key) ?? []), { ...entry, registry: basename(path) }]);
    }
  }
  return { index, notes };
}

function hfRowsFromPayload(payload, label) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.rows) || !Number.isInteger(payload.num_rows_total)) {
    throw new Error(`${label} is not a Hugging Face datasets-server filter response (expected rows[] and num_rows_total)`);
  }
  const rows = payload.rows.map((entry, index) => {
    if (!entry || typeof entry.row !== "object" || entry.row === null || Array.isArray(entry.row)) throw new Error(`${label}: row ${index} has no row object`);
    return entry.row;
  });
  return { rows, total: payload.num_rows_total };
}

function hfFilterUrl(dataset, category, offset) {
  const url = new URL(process.env.ARENA_UPDATER_HF_FILTER_URL ?? HF_FILTER_URL);
  url.search = new URLSearchParams({ ...dataset, where: `"category"='${category}'`, offset: String(offset), length: String(HF_PAGE_LENGTH) }).toString();
  return url;
}

async function fetchHfRows(category, dataset = HF_DATASET) {
  const rows = [];
  let total;
  do {
    const label = `Hugging Face ${dataset.config}/${category} page at offset ${rows.length}`;
    const page = hfRowsFromPayload(await fetchJson(hfFilterUrl(dataset, category, rows.length)), label);
    if (total !== undefined && page.total !== total) throw new Error("Hugging Face row total changed while paginating; rerun the update");
    total = page.total;
    if (total > HF_MAX_ROWS) throw new Error(`Hugging Face reports ${total} ${category} rows; refusing to read more than ${HF_MAX_ROWS}`);
    if (page.rows.length === 0 && rows.length < total) throw new Error(`${label} returned no rows before ${total} were read`);
    rows.push(...page.rows);
  } while (rows.length < total);
  return { rows, total };
}

// cost_per_task_p50 is published in the separate `agent` config (category `overall`).
async function fetchHfCostRows() {
  const { rows } = await fetchHfRows("overall", HF_AGENT_DATASET);
  return rows;
}

function parseAgentLeaderboard(rows, category) {
  const models = new Map();
  const publishDates = new Set();
  let categoryRows = 0;
  for (const row of rows) {
    if (row.category !== category) continue;
    categoryRows += 1;
    const name = row.model_name;
    if (typeof name !== "string" || !name.trim()) throw new Error(`Hugging Face ${category} row ${categoryRows} has no model_name`);
    if (typeof row.index_score !== "number" || !Number.isFinite(row.index_score)) throw new Error(`${name}: index_score must be a finite number`);
    publishDates.add(row.leaderboard_publish_date);
    const candidate = { name, organization: typeof row.organization === "string" ? row.organization : "", rating: row.index_score, rank: Number(row.rank) };
    const current = models.get(name);
    if (!current || candidate.rating > current.rating) models.set(name, candidate);
  }
  if (models.size < MIN_CREDIBLE_ROWS) throw new Error(`Parsed only ${models.size} ${category} rows; expected at least ${MIN_CREDIBLE_ROWS}. The Hugging Face leaderboard shape may have changed.`);
  if (publishDates.size !== 1) throw new Error(`Expected one leaderboard_publish_date across ${category} rows, found ${publishDates.size}`);
  const [snapshotDate] = publishDates;
  if (typeof snapshotDate !== "string" || !ISO_DATE.test(snapshotDate)) throw new Error(`Invalid leaderboard_publish_date: ${JSON.stringify(snapshotDate)}`);
  return { models, snapshotDate, categoryRows };
}

async function loadAgentFeed(options, board) {
  let rows;
  let total;
  let source;
  if (options.hfJson) {
    const path = resolve(options.hfJson);
    ({ rows, total } = hfRowsFromPayload(JSON.parse(await readFile(path, "utf8")), path));
    source = path;
  } else {
    ({ rows, total } = await fetchHfRows(board.category));
    source = `Hugging Face ${HF_DATASET.dataset} (${HF_DATASET.config}, category=${board.category})`;
  }
  if (rows.length < total) throw new Error(`Incomplete Hugging Face payload: ${rows.length} of ${total} rows present; save every page before using --hf-json`);
  if (rows.length > total) throw new Error(`Hugging Face payload has ${rows.length} rows but num_rows_total is ${total}; refusing to guess which rows to keep`);
  // Offline runs pass capability rows only, so cost data is skipped rather than fetched unexpectedly.
  const costRows = options.hfJson ? [] : await fetchHfCostRows();
  return { ...parseAgentLeaderboard(rows, board.category), source, total, costRows };
}

async function loadArenaFeed(options, board) {
  const sourceUrl = options.url ?? board.url;
  const page = options.html ? await readFile(resolve(options.html), "utf8") : await fetchHtml(sourceUrl);
  const models = parseLeaderboard(page);
  const { cutoff, votes } = metadata(page);
  return { models, source: options.html ?? sourceUrl, cutoff, votes, snapshotDate: cutoff ? cutoff.slice(0, 10) : undefined };
}

async function readRegistrySource(target, board) {
  try { return await readFile(target, "utf8"); }
  catch (error) {
    if (error.code === "ENOENT" && board.bootstrap) return undefined;
    throw error;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const board = LEADERBOARDS[options.leaderboard];
  const agent = board.source === "huggingface";
  const target = resolve(options.target ?? resolve(options.repo, board.target));
  const feed = agent ? await loadAgentFeed(options, board) : await loadArenaFeed(options, board);
  const arenaModels = feed.models;
  const aliases = await loadAliases(resolve(options.aliases));
  const slugOverrides = await loadAliases(resolve(options.slugOverrides));
  const pendingOpenRouterModels = await loadPendingOpenRouterModels(options.openrouterPending);
  const goCanonicalModels = agent ? await loadGoCanonicalModels(options.goCanonical) : {};
  for (const name of pendingOpenRouterModels) {
    if (slugOverrides[name]) throw new Error(`${name} cannot be both OpenRouter-pending and have a reviewed slug override`);
  }
  const deprecatedModels = await loadDeprecatedModels(options.deprecatedModels);
  const registrySource = await readRegistrySource(target, board);
  const registry = registrySource === undefined ? new Map() : parseRegistry(registrySource);
  if (registry.size === 0 && !board.bootstrap) throw new Error("No model entries with name and arenaScore were found in the target registry");
  const bootstrap = registry.size === 0;
  const registryByComparison = new Map();
  const registryByTokens = new Map();
  for (const name of registry.keys()) {
    for (const [map, key] of [[registryByComparison, comparisonKey(name)], [registryByTokens, tokenKey(name)]]) {
      const matches = map.get(key) ?? [];
      matches.push(name);
      map.set(key, matches);
    }
  }
  function resolveRegistryName(arenaName) {
    const comparisonMatches = registryByComparison.get(comparisonKey(arenaName)) ?? [];
    if (comparisonMatches.length === 1) return comparisonMatches[0];
    if (comparisonMatches.length > 1) throw new Error(`Arena model ${JSON.stringify(arenaName)} matches multiple repository models: ${comparisonMatches.join(", ")}. Add an explicit alias.`);
    const tokenMatches = registryByTokens.get(tokenKey(arenaName)) ?? [];
    if (tokenMatches.length === 1) return tokenMatches[0];
    if (tokenMatches.length > 1) throw new Error(`Arena model ${JSON.stringify(arenaName)} matches multiple repository models: ${tokenMatches.join(", ")}. Add an explicit alias.`);
    return undefined;
  }
  const resolvedScores = new Map();
  const matchedArenaNames = new Set();
  for (const [arenaName, model] of arenaModels) {
    const targetName = aliases[arenaName] ?? resolveRegistryName(arenaName);
    if (targetName !== undefined && registry.has(targetName)) {
      if (resolvedScores.has(targetName)) throw new Error(`Multiple Arena models map to repository model ${JSON.stringify(targetName)}`);
      resolvedScores.set(targetName, Math.round(model.rating));
      matchedArenaNames.add(arenaName);
    }
  }
  if (!bootstrap && resolvedScores.size < MIN_CREDIBLE_ROWS) throw new Error(`Matched only ${resolvedScores.size} repository models; refusing to update`);
  // cost_per_task_p50 joins by the same Arena name -> registry name resolution as scores.
  const costByArenaName = new Map();
  for (const row of feed.costRows ?? []) {
    if (typeof row.model_name !== "string" || !row.model_name) throw new Error("Hugging Face agent cost row has no model_name");
    const value = row.cost_per_task_p50;
    costByArenaName.set(row.model_name, typeof value === "number" && Number.isFinite(value) ? value : null);
  }
  const resolvedCosts = new Map();
  for (const [arenaName, value] of costByArenaName) {
    const targetName = aliases[arenaName] ?? resolveRegistryName(arenaName);
    if (targetName !== undefined && registry.has(targetName) && !resolvedCosts.has(targetName)) resolvedCosts.set(targetName, value);
  }
  const scoreUpdate = updateSource(bootstrap ? registrySkeleton(board, feed.snapshotDate) : registrySource, resolvedScores, resolvedCosts);
  const unmatchedArenaModels = [...arenaModels.values()].filter((model) => !matchedArenaNames.has(model.name));
  // Every leaderboard adds missing models under the same metadata/price gate.
  const additions = unmatchedArenaModels.map((model) => ({ ...model, arenaScore: Math.round(model.rating) }));
  const catalog = await loadOpenRouterCatalog(options.openrouterJson);
  const reuse = agent ? await loadReuseIndex(options.repo, board.reuseRegistries) : { index: new Map(), notes: [] };
  const resolveListing = agent
    ? agentListingResolver({ catalog, reuseIndex: reuse.index, slugOverrides, pendingOpenRouterModels, goCanonicalModels })
    : htmlListingResolver({ slugOverrides, pendingOpenRouterModels, deprecatedModels });
  const modelUpdate = addModels(scoreUpdate.updated, additions, aliases, resolveListing, costByArenaName);
  let updated = sortModels(modelUpdate.updated);
  if (feed.snapshotDate && board.snapshot) updated = updateSnapshotDate(updated, board.snapshot, feed.snapshotDate);
  if (board.bootstrap && !hasSnapshotMarkers(updated, board.snapshot)) throw new Error(`Generated registry lacks the "${board.snapshot.label}" comment or the ${board.snapshot.dateExport} export`);
  const { added } = modelUpdate;
  const changes = scoreUpdate.changes;
  const unmatchedArena = [...arenaModels.keys()].filter((name) => !matchedArenaNames.has(name)).sort();
  const unmatchedRegistry = [...registry.keys()].filter((name) => !resolvedScores.has(name)).sort();
  console.log(`Leaderboard: ${options.leaderboard}`);
  console.log(`Source: ${feed.source}`);
  if (agent) {
    console.log(`Arena reference: ${board.url}`);
    console.log(`Snapshot date: ${feed.snapshotDate}`);
    console.log(`Hugging Face rows: ${feed.total} total, ${feed.categoryRows} in category ${board.category}`);
  } else {
    console.log(`Vote cutoff: ${feed.cutoff ?? "unknown"}`);
    console.log(`Total votes: ${feed.votes ?? "unknown"}`);
  }
  console.log(`Parsed Arena models: ${arenaModels.size}`);
  if (bootstrap) console.log(`Target ${target} is missing or has no entries; ${options.write ? "creating" : "--write will create"} it from the leaderboard.`);
  console.log(`Matched repository models: ${resolvedScores.size} / ${registry.size}`);
  console.log(`Changed scores: ${changes.length}`);
  for (const { name, oldScore, newScore } of changes) console.log(`  ${name}: ${oldScore} -> ${newScore}`);
  console.log(`New models: ${added.length}`);
  for (const { name, provider, arenaScore, openrouterSlug, openrouterStatus, deprecated, listingSource, note, canonicalId, canonicalSource } of added) {
    const listing = listingSource ? ` [${listingSource}${note ? `: ${note}` : ""}]` : "";
    const canonical = canonicalId ? `, canonicalId=${canonicalId}` : !openrouterStatus && canonicalSource ? `, canonicalId=<${canonicalSource}>` : "";
    console.log(`  ${name}: provider=${provider}, arenaScore=${arenaScore}, ${openrouterStatus ? `openrouterStatus=${openrouterStatus}` : `openrouterSlug=${openrouterSlug}`}${deprecated ? ", deprecated=true (explicit list)" : ""}${canonical}${listing}`);
  }
  if (agent) {
    const missingCanonical = added.filter((entry) => !entry.openrouterStatus && entry.canonicalSource === undefined).map((entry) => entry.arenaName);
    if (missingCanonical.length) throw new Error(`New priced models lack a reviewed canonical identity decision (${missingCanonical.join(", ")}). Agent: verify each model's canonical ID against models.dev (agreement across providers), the OpenCode Go plan catalog, and the checked-in snapshot, record the canonical ID or null in references/opencode-go-canonical.json, and rerun. Pending entries are exempt until they gain a verified listing.`);
  }
  console.log(`AA-Omniscience lookup needed for new models (${added.length}): ${added.map(({ name }) => name).join(", ") || "none"}`);
  if (agent) {
    const sourceCounts = new Map();
    for (const { listingSource } of added) sourceCounts.set(listingSource, (sourceCounts.get(listingSource) ?? 0) + 1);
    console.log(`New listing sources: ${[...sourceCounts].map(([key, count]) => `${key}=${count}`).join(", ") || "none"}`);
    const attachedCanonical = added.filter((entry) => entry.canonicalId).length;
    const absentCanonical = added.filter((entry) => !entry.openrouterStatus && !entry.canonicalId).length;
    console.log(`Canonical identity: ${attachedCanonical} attached, ${absentCanonical} no known id`);
    const pendingNames = parseRegistryEntries(updated).filter((entry) => entry.pending).map((entry) => entry.name);
    console.log(`OpenRouter-pending entries in resulting registry (${pendingNames.length}): ${pendingNames.join(", ") || "none"}`);
  }
  for (const note of reuse.notes) console.log(`Note: ${note}`);
  console.log(`Arena models to add (${unmatchedArena.length}): ${unmatchedArena.join(", ") || "none"}`);
  console.log(`Unmatched repository models (${unmatchedRegistry.length}): ${unmatchedRegistry.join(", ") || "none"}`);
  console.log(`OpenRouter source: ${options.openrouterJson ?? "https://openrouter.ai/api/v1/models (live)"}`);
  checkVisibility(updated, catalog);
  if (options.write) { await atomicWrite(target, updated); console.log(`Updated: ${target}`); }
  else console.log("Dry run only; pass --write to update the registry.");
}

main().catch((error) => { console.error(`error: ${error.message}`); process.exitCode = 1; });
