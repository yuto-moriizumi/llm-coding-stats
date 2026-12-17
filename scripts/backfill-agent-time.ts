#!/usr/bin/env node
/**
 * Backfill `timePerTask` (Time per task, P50, in minutes) on the two agent
 * registries from `scripts/agent-time-p50.json`.
 *
 * Each Arena Agent leaderboard has its OWN "Time per task (P50)" column:
 *   - `code` (https://arena.ai/leaderboard/agent/code) -> agent-code-models.ts
 *   - `chat` (https://arena.ai/leaderboard/agent/chat) -> agent-chat-models.ts
 * The two sections are applied independently; never copy one page's values to
 * the other. A null source value (leaderboard "N/A") omits the field, and
 * models missing from a registry are reported and skipped.
 *
 * Idempotent: re-running produces no diff.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const SNAPSHOT = resolve(ROOT, "scripts/agent-time-p50.json");
const REGISTRIES = {
  code: "app/data/agent-code-models.ts",
  chat: "app/data/agent-chat-models.ts",
} as const;

/**
 * Arena display names that do not normalize 1:1 to a registry name.
 * Add an entry only on identity evidence (e.g. the registry entry's
 * canonicalId denotes the same release the page now displays) — never
 * to force a merely similar name to match.
 */
const ALIASES: Record<string, string> = {
  "Claude Fable 5 (High)": "claude-fable-5",
  // Page now displays "Muse Ember 1.0 (Max)"; the registry entry
  // muse-ember-max carries canonicalId meta/muse-ember-1.0 (same release).
  "Muse Ember 1.0 (Max)": "muse-ember-max",
  "Solar Pro 4": "solar-pro4",
};

const ENTRY = /\{\s*name:\s*"(?:\\.|[^"\\])*"[^\n]*?\}/g;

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

/** Set or remove `timePerTask` without disturbing other fields. */
function applyTime(entry: string, value: number | null): string {
  const existing =
    /\btimePerTask:\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(entry);
  if (value === null) {
    return existing
      ? entry.replace(/\s*,\s*timePerTask:\s*[^,}\s]+/, "")
      : entry;
  }
  const field = `timePerTask: ${JSON.stringify(value)}`;
  if (existing) {
    return (
      entry.slice(0, existing.index) +
      field +
      entry.slice(existing.index + existing[0].length)
    );
  }
  return entry.replace(/\s*\}$/, (closing) => `, ${field}${closing}`);
}

function backfill(
  path: string,
  values: Record<string, number | null>,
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
      map.set(key, [...(map.get(key) ?? []), name]);
    }
  }

  function resolveName(display: string): string | undefined {
    const aliased = ALIASES[display];
    if (aliased !== undefined) return names.includes(aliased) ? aliased : undefined;
    const comparisonMatches = byComparison.get(comparisonKey(display)) ?? [];
    if (comparisonMatches.length === 1) return comparisonMatches[0];
    const tokenMatches = byTokens.get(tokenKey(display)) ?? [];
    if (tokenMatches.length === 1) return tokenMatches[0];
    return undefined;
  }

  const desired = new Map<string, number | null>();
  const unmatched: string[] = [];
  for (const [display, value] of Object.entries(values)) {
    const target = resolveName(display);
    if (target === undefined) {
      unmatched.push(display);
      continue;
    }
    if (desired.has(target)) {
      throw new Error(`Multiple leaderboard rows map to registry entry ${JSON.stringify(target)}`);
    }
    desired.set(target, value);
  }

  // The section is authoritative: a registry entry with no snapshot row has
  // its timePerTask removed. This also clears values copied from another page.
  const updated = source.replace(ENTRY, (entry: string) => {
    const name = decode(/\{\s*name:\s*"((?:\\.|[^"\\])*)"/.exec(entry)?.[1] ?? "");
    return applyTime(entry, desired.get(name) ?? null);
  });
  writeFileSync(resolve(ROOT, path), updated);

  const written = [...desired.values()].filter((v) => v !== null).length;
  const noRow = names.filter((n) => !desired.has(n));
  console.log(`${path}`);
  console.log(`  entries matched: ${desired.size}`);
  console.log(`  timePerTask written: ${written}`);
  console.log(`  leaderboard rows with no registry counterpart (${unmatched.length}): ${unmatched.join(", ") || "none"}`);
  console.log(`  registry entries with no leaderboard row (${noRow.length}): ${noRow.join(", ") || "none"}`);
}

function main(): void {
  const snapshot: unknown = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
  if (!snapshot || typeof snapshot !== "object") {
    throw new Error(`Invalid snapshot: ${SNAPSHOT}`);
  }
  for (const [key, path] of Object.entries(REGISTRIES)) {
    const values = (snapshot as Record<string, unknown>)[key];
    if (!values || typeof values !== "object" || Array.isArray(values)) {
      throw new Error(`Snapshot section "${key}" must be an object`);
    }
    for (const [name, value] of Object.entries(values as Record<string, unknown>)) {
      if (
        value !== null &&
        (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
      ) {
        throw new Error(`Invalid time value in "${key}" for ${JSON.stringify(name)}: ${String(value)}`);
      }
    }
    backfill(path, values as Record<string, number | null>);
  }
}

main();
