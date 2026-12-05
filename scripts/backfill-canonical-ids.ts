#!/usr/bin/env node
/**
 * Backfill `canonicalId` on every registry entry whose `openrouterSlug`
 * resolves through models.dev's OpenRouter catalog.
 *
 * - Source of truth: https://models.dev/api.json (openrouter provider)
 * - Idempotent: existing `canonicalId` values are left untouched.
 * - Pending entries (no slug) and slugs missing from models.dev are skipped.
 *
 * Writes a machine-readable report to /tmp/opencode/canonical-report.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const REGISTRIES = [
  "app/data/llm-models.ts",
  "app/data/chat-models.ts",
  "app/data/agent-code-models.ts",
  "app/data/agent-chat-models.ts",
] as const;

const MODELS_DEV_URL = "https://models.dev/api.json";
const GO_MODELS_URL = "https://opencode.ai/inference/go/v1/models";
const REPORT_PATH = "/tmp/opencode/canonical-report.json";

const ENTRY = /\{\s*name:\s*"(?:\\.|[^"\\])*"[^\n]*?\}/g;
const SLUG = /openrouterSlug:\s*"((?:\\.|[^"\\])*)"/;

interface ModelsDevProvider {
  models: Record<string, { canonical_model_id?: string | null }>;
}
interface ModelsDevPayload {
  openrouter?: ModelsDevProvider;
}
interface GoModel {
  id: string;
  canonical_id?: string | null;
  type?: string;
}

interface RegistryEntry {
  name: string;
  slug: string;
  canonicalId?: string;
}

function decode(jsonString: string): string {
  return JSON.parse(`"${jsonString}"`) as string;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`${url} returned HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function buildCanonicalMap(payload: ModelsDevPayload): Map<string, string> {
  const models = payload.openrouter?.models;
  if (!models) {
    throw new Error("models.dev payload has no openrouter provider");
  }
  const map = new Map<string, string>();
  for (const [slug, model] of Object.entries(models)) {
    const canonical = model.canonical_model_id;
    if (typeof canonical === "string" && canonical.length > 0) {
      map.set(slug, canonical);
    }
  }
  return map;
}

interface RegistryStats {
  entries: number;
  withSlug: number;
  resolved: number;
  unresolved: string[];
  entriesWithCanonical: RegistryEntry[];
}

function backfillRegistry(
  path: string,
  canonicalBySlug: Map<string, string>,
): { source: string; stats: RegistryStats } {
  const source = readFileSync(resolve(ROOT, path), "utf8");
  const stats: RegistryStats = {
    entries: 0,
    withSlug: 0,
    resolved: 0,
    unresolved: [],
    entriesWithCanonical: [],
  };

  const updated = source.replace(ENTRY, (entry: string) => {
    stats.entries += 1;
    const slugMatch = SLUG.exec(entry);
    if (!slugMatch) {
      return entry;
    }
    stats.withSlug += 1;
    const slug = decode(slugMatch[1]);
    const canonicalId = canonicalBySlug.get(slug);
    if (!canonicalId) {
      stats.unresolved.push(slug);
      return entry;
    }
    stats.resolved += 1;
    const name = decode(/\{\s*name:\s*"((?:\\.|[^"\\])*)"/.exec(entry)?.[1] ?? "");
    stats.entriesWithCanonical.push({ name, slug, canonicalId });
    if (/\bcanonicalId:/.test(entry)) {
      return entry;
    }
    const field = `, canonicalId: ${JSON.stringify(canonicalId)}`;
    return entry.replace(/\s*\}$/, (closing) => `${field}${closing}`);
  });

  return { source: updated, stats };
}

/** Strip a trailing release/date suffix so renames like -0902 / -1017 compare equal. */
function normalizeCanonicalId(canonicalId: string): string {
  return canonicalId.replace(/[-_]\d{4,8}$/, "");
}

interface AliasCandidate {
  goCanonicalId: string;
  registrySlug: string;
  registryCanonicalId: string;
  files: string[];
}

async function main(): Promise<void> {
  const [modelsDev, goPayload] = await Promise.all([
    fetchJson<ModelsDevPayload>(MODELS_DEV_URL),
    fetchJson<{ data: GoModel[] }>(GO_MODELS_URL),
  ]);
  const canonicalBySlug = buildCanonicalMap(modelsDev);

  const registryEntries = new Map<string, RegistryEntry[]>();
  const unresolved: Record<string, string[]> = {};

  for (const path of REGISTRIES) {
    const { source, stats } = backfillRegistry(path, canonicalBySlug);
    writeFileSync(resolve(ROOT, path), source);
    registryEntries.set(path, stats.entriesWithCanonical);
    unresolved[path] = stats.unresolved;
    console.log(`\n${path}`);
    console.log(`  entries: ${stats.entries}`);
    console.log(`  entries with slug: ${stats.withSlug}`);
    console.log(`  resolved: ${stats.resolved}`);
    console.log(`  unresolved: ${stats.unresolved.length}`);
    if (stats.unresolved.length > 0) {
      console.log(`  unresolved slugs: ${stats.unresolved.join(", ")}`);
    }
  }

  const go = goPayload.data
    .filter((model) => model.type === "chat")
    .map((model) => {
      const canonicalId =
        typeof model.canonical_id === "string" && model.canonical_id.length > 0 ? model.canonical_id : null;
      const matches: Record<string, string[]> = {};
      if (canonicalId !== null) {
        for (const [path, entries] of registryEntries) {
          const names = entries.filter((entry) => entry.canonicalId === canonicalId).map((entry) => entry.name);
          if (names.length > 0) {
            matches[path] = names;
          }
        }
      }
      return { goId: model.id, canonicalId, matches };
    });

  const goCanonicalIds = new Set(go.map((entry) => entry.canonicalId).filter((id): id is string => id !== null));
  const aliasCandidates: AliasCandidate[] = [];
  for (const entry of go) {
    if (entry.canonicalId === null) continue;
    const normalized = normalizeCanonicalId(entry.canonicalId);
    for (const [path, entries] of registryEntries) {
      for (const registryEntry of entries) {
        if (registryEntry.canonicalId === entry.canonicalId) continue;
        if (!registryEntry.canonicalId || !goCanonicalIds.has(entry.canonicalId)) continue;
        if (normalizeCanonicalId(registryEntry.canonicalId) !== normalized) continue;
        let candidate = aliasCandidates.find(
          (item) =>
            item.goCanonicalId === entry.canonicalId &&
            item.registrySlug === registryEntry.slug &&
            item.registryCanonicalId === registryEntry.canonicalId,
        );
        if (!candidate) {
          candidate = {
            goCanonicalId: entry.canonicalId,
            registrySlug: registryEntry.slug,
            registryCanonicalId: registryEntry.canonicalId,
            files: [],
          };
          aliasCandidates.push(candidate);
        }
        if (!candidate.files.includes(path)) candidate.files.push(path);
      }
    }
  }

  console.log(`\nGo plan: ${go.length} chat models`);
  for (const entry of go) {
    const files = Object.keys(entry.matches);
    const summary = files.length
      ? files.map((path) => `${path}: ${entry.matches[path].join(", ")}`).join(" | ")
      : "(no registry entry resolves to this canonical id)";
    console.log(`  ${entry.goId} -> ${entry.canonicalId} :: ${summary}`);
  }
  console.log(`\nAlias candidates: ${aliasCandidates.length}`);
  for (const candidate of aliasCandidates) {
    console.log(
      `  ${candidate.goCanonicalId} <- ${candidate.registrySlug} => ${candidate.registryCanonicalId} (${candidate.files.join(", ")})`,
    );
  }

  const report = { go, aliasCandidates, unresolved };
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nReport written to ${REPORT_PATH}`);
}

main().catch((error: unknown) => {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
