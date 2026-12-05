#!/usr/bin/env node
/**
 * Backfill `costPerTask` (USD/task, p50) on the agent registries from the
 * lmarena-ai/leaderboard-dataset Hugging Face mirror.
 *
 * Cost lives in config `agent`, split `latest`, column `cost_per_task_p50`
 * (category `overall`). Category membership/scores live in config
 * `agent_capability`. Names are joined with the same normalization used by
 * .agents/skills/update-arena-code-data.
 *
 * Idempotent: re-running produces no diff. A null source cost omits the field.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const REGISTRIES = [
  { path: "app/data/agent-code-models.ts", category: "code" },
  { path: "app/data/agent-chat-models.ts", category: "chat" },
] as const;
const ALIASES_PATH = resolve(
  ROOT,
  ".agents/skills/update-arena-code-data/references/model-aliases.json",
);

const HF_FILTER_URL = "https://datasets-server.huggingface.co/filter";
const HF_DATASET = "lmarena-ai/leaderboard-dataset";
const HF_PAGE_LENGTH = 100;
const HF_MAX_ROWS = 1_000;
const COST_CONFIG = "agent";
const CAPABILITY_CONFIG = "agent_capability";

const ENTRY = /\{\s*name:\s*"(?:\\.|[^"\\])*"[^\n]*?\}/g;

interface HfRow {
  model_name?: unknown;
  category?: unknown;
  cost_per_task_p50?: unknown;
}
interface HfPayload {
  rows?: Array<{ row?: HfRow }>;
  num_rows_total?: unknown;
}

function decode(jsonString: string): string {
  return JSON.parse(`"${jsonString}"`) as string;
}

function comparisonKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[()]/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function tokenKey(value: string): string {
  return comparisonKey(value).split("-").filter(Boolean).sort().join("-");
}

function hfFilterUrl(config: string, category: string, offset: number): URL {
  const url = new URL(HF_FILTER_URL);
  url.search = new URLSearchParams({
    dataset: HF_DATASET,
    config,
    split: "latest",
    where: `"category"='${category}'`,
    offset: String(offset),
    length: String(HF_PAGE_LENGTH),
  }).toString();
  return url;
}

async function fetchHfRows(config: string, category: string): Promise<HfRow[]> {
  const rows: HfRow[] = [];
  let total: number | undefined;
  do {
    const url = hfFilterUrl(config, category, rows.length);
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (!response.ok) {
      throw new Error(`${url.toString()} returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as HfPayload;
    if (!Array.isArray(payload.rows) || typeof payload.num_rows_total !== "number") {
      throw new Error(`${config}/${category} is not a datasets-server filter response`);
    }
    if (total !== undefined && total !== payload.num_rows_total) {
      throw new Error("Hugging Face row total changed while paginating; rerun");
    }
    total = payload.num_rows_total;
    if (total > HF_MAX_ROWS) {
      throw new Error(`Refusing to read ${total} rows for ${config}/${category}`);
    }
    const page = payload.rows.map((entry, index) => {
      if (!entry || typeof entry.row !== "object" || entry.row === null) {
        throw new Error(`${config}/${category} row ${index} has no row object`);
      }
      return entry.row;
    });
    if (page.length === 0 && rows.length < total) {
      throw new Error(`${config}/${category} returned no rows before ${total} were read`);
    }
    rows.push(...page);
  } while (rows.length < total);
  return rows;
}

function loadAliases(): Record<string, string> {
  const aliases: unknown = JSON.parse(readFileSync(ALIASES_PATH, "utf8"));
  if (!aliases || Array.isArray(aliases) || typeof aliases !== "object") {
    throw new Error(`Invalid alias map: ${ALIASES_PATH}`);
  }
  return aliases as Record<string, string>;
}

function costText(value: number | null): string {
  return value === null ? "null" : JSON.stringify(value);
}

function applyCost(entry: string, value: number | null): string {
  const existing = /\bcostPerTask:\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(entry);
  if (value === null) {
    return existing ? entry.replace(/\s*,\s*costPerTask:\s*[^,}\s]+/, "") : entry;
  }
  const field = `costPerTask: ${costText(value)}`;
  if (existing) {
    return entry.slice(0, existing.index) + field + entry.slice(existing.index + existing[0].length);
  }
  return entry.replace(/\s*\}$/, (closing) => `, ${field}${closing}`);
}

function backfill(
  path: string,
  capabilityRows: HfRow[],
  costByName: Map<string, number | null>,
  aliases: Record<string, string>,
): void {
  const source = readFileSync(resolve(ROOT, path), "utf8");
  const names = [...source.matchAll(ENTRY)].map((match) =>
    decode(/\{\s*name:\s*"((?:\\.|[^"\\])*)"/.exec(match[0])?.[1] ?? ""),
  );

  const byComparison = new Map<string, string[]>();
  const byTokens = new Map<string, string[]>();
  for (const name of names) {
    for (const [map, key] of [
      [byComparison, comparisonKey(name)],
      [byTokens, tokenKey(name)],
    ] as const) {
      const list = map.get(key) ?? [];
      list.push(name);
      map.set(key, list);
    }
  }

  function resolveName(hfName: string): string | undefined {
    const aliased = aliases[hfName];
    if (aliased !== undefined) return names.includes(aliased) ? aliased : undefined;
    const comparisonMatches = byComparison.get(comparisonKey(hfName)) ?? [];
    if (comparisonMatches.length === 1) return comparisonMatches[0];
    const tokenMatches = byTokens.get(tokenKey(hfName)) ?? [];
    if (tokenMatches.length === 1) return tokenMatches[0];
    return undefined;
  }

  const desiredCost = new Map<string, number | null>();
  const matched = new Set<string>();
  const unmatchedHf: string[] = [];
  for (const row of capabilityRows) {
    const hfName = typeof row.model_name === "string" ? row.model_name : "";
    if (!hfName) throw new Error(`${path}: capability row has no model_name`);
    const target = resolveName(hfName);
    if (target === undefined) {
      unmatchedHf.push(hfName);
      continue;
    }
    if (desiredCost.has(target)) {
      throw new Error(`Multiple Hugging Face rows map to registry entry ${JSON.stringify(target)}`);
    }
    matched.add(target);
    const raw = costByName.get(hfName);
    desiredCost.set(target, typeof raw === "number" && Number.isFinite(raw) ? raw : null);
  }

  const updated = source.replace(ENTRY, (entry: string) => {
    const name = decode(/\{\s*name:\s*"((?:\\.|[^"\\])*)"/.exec(entry)?.[1] ?? "");
    if (!desiredCost.has(name)) return entry;
    return applyCost(entry, desiredCost.get(name) ?? null);
  });
  writeFileSync(resolve(ROOT, path), updated);

  const written = [...desiredCost.values()].filter((value): value is number => value !== null).length;
  const withoutCost = [...desiredCost.entries()]
    .filter(([, value]) => value === null)
    .map(([name]) => name);
  const noHfRow = names.filter((name) => !matched.has(name));

  console.log(`\n${path}`);
  console.log(`  entries matched: ${matched.size}`);
  console.log(`  cost written: ${written}`);
  console.log(`  left without cost (${withoutCost.length}): ${withoutCost.join(", ") || "none"}`);
  console.log(`  HF rows with no registry counterpart (${unmatchedHf.length}): ${unmatchedHf.join(", ") || "none"}`);
  console.log(`  registry entries with no HF row (${noHfRow.length}): ${noHfRow.join(", ") || "none"}`);
}

async function main(): Promise<void> {
  const aliases = loadAliases();
  const costRows = await fetchHfRows(COST_CONFIG, "overall");
  const costByName = new Map<string, number | null>();
  for (const row of costRows) {
    if (typeof row.model_name !== "string" || !row.model_name) {
      throw new Error("agent cost row has no model_name");
    }
    if (costByName.has(row.model_name)) {
      throw new Error(`Duplicate agent cost row for ${JSON.stringify(row.model_name)}`);
    }
    const value = row.cost_per_task_p50;
    costByName.set(row.model_name, typeof value === "number" && Number.isFinite(value) ? value : null);
  }
  console.log(`Hugging Face ${COST_CONFIG}/overall rows: ${costRows.length}`);

  for (const registry of REGISTRIES) {
    const capabilityRows = await fetchHfRows(CAPABILITY_CONFIG, registry.category);
    console.log(`\nHugging Face ${CAPABILITY_CONFIG}/${registry.category} rows: ${capabilityRows.length}`);
    backfill(registry.path, capabilityRows, costByName, aliases);
  }
}

main().catch((error: unknown) => {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
