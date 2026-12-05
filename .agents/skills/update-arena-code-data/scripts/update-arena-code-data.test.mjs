import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { execFile, spawnSync } from "node:child_process";

const script = fileURLToPath(new URL("./update-arena-code-data.mjs", import.meta.url));
const newNames = ["claude-fable-5.1-max", "qwen3.8-max-0902"];

async function fixture(t, { leaderboard = "code", additions = [], existingSlug, pricing, catalogOverride, deprecated = false, displayNames = {}, extraCatalog = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "arena-visibility-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const models = Array.from({ length: 20 }, (_, i) => ({
    name: `model-${i}`, slug: i === 0 && existingSlug ? existingSlug : `anthropic/model-${i}`,
  }));
  const source = `export const LLM_MODELS = [\n${models.map((m, i) => `  { name: "${m.name}", provider: "anthropic", arenaScore: ${1500 - i}, openrouterSlug: "${m.slug}"${i === 0 && deprecated ? ", deprecated: true" : ""} },`).join("\n")}\n];\n`;
  const rows = [...models.map(m => m.name), ...additions].map((name, i) => ({
    rank: i + 1, rankUpper: null, rankLower: null, modelKey: name, modelDisplayName: displayNames[name] ?? name,
    rating: 1500 - i, modelOrganization: name.startsWith("qwen") ? "Alibaba" : "Anthropic",
  }));
  const catalog = { data: models.map((m, i) => ({
    id: `anthropic/model-${i}`, pricing: i === 0 && pricing !== undefined ? pricing : { prompt: "0.000001", completion: "0.000002" },
  })) };
  catalog.data.push(
    { id: "anthropic/claude-fable-5.1", pricing: { prompt: "0.00001", completion: "0.00005" } },
    { id: "qwen/qwen3.8-max-0902", pricing: { prompt: "0.000002", completion: "0.000006" } },
    ...extraCatalog,
  );
  const target = join(dir, "models.ts");
  const html = join(dir, "arena.html");
  const json = join(dir, "openrouter.json");
  await Promise.all([
    writeFile(target, source),
    writeFile(html, JSON.stringify(JSON.stringify(rows))),
    writeFile(json, JSON.stringify(catalogOverride ?? catalog)),
  ]);
  return {
    source, target, dir, html,
    run: (...args) => spawnSync(process.execPath, [script, "--leaderboard", leaderboard, "--target", target, "--html", html, "--openrouter-json", json, ...args], { encoding: "utf8" }),
  };
}

for (const leaderboard of ["code", "chat"]) {
test(`${leaderboard}: reviewed Fable/Qwen IDs are used; dry run preserves bytes; write preserves existing metadata`, async t => {
  const f = await fixture(t, { leaderboard, additions: newNames });
  let result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(f.target, "utf8"), f.source);
  result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.match(updated, /name: "claude-fable-5.1-max"[^\n]*openrouterSlug: "anthropic\/claude-fable-5.1"/);
  assert.match(updated, /name: "qwen3.8-max-0902"[^\n]*openrouterSlug: "qwen\/qwen3.8-max-0902"/);
  assert.equal(updated.split("\n").filter(line => !newNames.some(name => line.includes(`name: "${name}"`))).join("\n"), f.source);
});

for (const [label, options] of [
  ["unknown inferred ID for a new model", { additions: ["unknown-max"] }],
  ["unknown existing ID even with unchanged score", { existingSlug: "anthropic/missing" }],
  ["missing prices", { pricing: {} }],
  ["non-finite prices", { pricing: { prompt: "Infinity", completion: "0.1" } }],
  ["negative price", { pricing: { prompt: "-1", completion: "0.1" } }],
  ["negative price that rounds to zero", { pricing: { prompt: "-0.000000001", completion: "0.1" } }],
  ["zero prices", { pricing: { prompt: "0", completion: "0" } }],
  ["prices rounded to zero by the app", { pricing: { prompt: "0.000000001", completion: "0.000000001" } }],
  ["empty catalog", { catalogOverride: { data: [] } }],
  ["malformed catalog", { catalogOverride: { error: "unavailable" } }],
]) {
  test(`${leaderboard}: ${label} blocks dry run and write without modifying target`, async t => {
    const f = await fixture(t, { ...options, leaderboard });
    for (const args of [[], ["--write"]]) {
      const result = f.run(...args);
      assert.equal(result.status, 1, result.stdout);
      assert.equal(await readFile(f.target, "utf8"), f.source);
    }
  });
}

test(`${leaderboard}: intentionally deprecated entries remain unchanged and do not block`, async t => {
  const f = await fixture(t, { leaderboard, existingSlug: "anthropic/retired", deprecated: true });
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(f.target, "utf8"), f.source);
});

test(`${leaderboard}: zero input price is allowed when output price remains positive`, async t => {
  const f = await fixture(t, { leaderboard, pricing: { prompt: "0", completion: "0.000001" } });
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
});

test(`${leaderboard}: only explicitly listed new models may be added as deprecated`, async t => {
  const f = await fixture(t, { leaderboard, additions: ["retired-model"] });
  const list = join(f.dir, "deprecated.json");
  await writeFile(list, JSON.stringify(["retired-model", "model-0"]));
  assert.equal(f.run().status, 1);
  const result = f.run("--deprecated-models", list, "--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.match(updated, /name: "retired-model"[^\n]*deprecated: true/);
  assert.doesNotMatch(updated, /name: "model-0"[^\n]*deprecated: true/);
});

test(`${leaderboard}: a deprecation list cannot bypass validation for existing models`, async t => {
  const f = await fixture(t, { leaderboard, existingSlug: "anthropic/missing" });
  const list = join(f.dir, "deprecated.json");
  await writeFile(list, JSON.stringify(["model-0"]));
  const result = f.run("--deprecated-models", list, "--write");
  assert.equal(result.status, 1);
  assert.equal(await readFile(f.target, "utf8"), f.source);
});

test(`${leaderboard}: score updates reorder whole entries and preserve metadata`, async t => {
  const f = await fixture(t, { leaderboard });
  const html = await readFile(f.html, "utf8");
  await writeFile(f.html, html.replace('\\"rating\\":1481', '\\"rating\\":1600'));
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.match(updated.split("\n")[1], /name: "model-19"[^\n]*arenaScore: 1600[^\n]*openrouterSlug: "anthropic\/model-19"/);
});

test(`${leaderboard}: friendly Arena display names match existing entries and slugify new additions`, async t => {
  const f = await fixture(t, {
    leaderboard,
    additions: ["Fancy Model (Max)"],
    displayNames: { "model-0": "0 Model", "model-3": "Model 3" },
    extraCatalog: [{ id: "anthropic/fancy-model-max", pricing: { prompt: "0.000001", completion: "0.000002" } }],
  });
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  // Matching all 20 existing entries proves the friendly names were resolved;
  // the new addition keeps a slug-style repository name.
  assert.match(updated, /name: "fancy-model-max"[^\n]*openrouterSlug: "anthropic\/fancy-model-max"/);
  assert.doesNotMatch(updated, /name: "Fancy Model \(Max\)"/);
});
}

test("chat snapshot comment follows the Arena vote cutoff through the shared snapshot updater", async (t) => {
  const f = await fixture(t, { leaderboard: "chat" });
  await writeFile(f.target, `/** Text Arena Overall snapshot: 2026-11-22. Unavailable historical entries are marked deprecated. */\n${f.source}`);
  const html = await readFile(f.html, "utf8");
  await writeFile(f.html, `${html}\n\\"voteCutoffISOString\\":\\"2026-12-03T10:00:00.000Z\\"`);
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  assert.match(await readFile(f.target, "utf8"), /^\/\*\* Text Arena Overall snapshot: 2026-12-03\. Unavailable/);
});

test("code and chat never bootstrap a missing registry", async (t) => {
  for (const leaderboard of ["code", "chat"]) {
    const f = await fixture(t, { leaderboard });
    await rm(f.target);
    const result = f.run("--write");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ENOENT/);
    await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });
  }
});

// Agent leaderboards read Hugging Face datasets-server rows; tests run offline through --hf-json.
const AGENT_TARGETS = { "agent-code": "agent-code-models.ts", "agent-chat": "agent-chat-models.ts" };
const HF_DATE = "2026-12-03";
const LLM_MODELS_TS = `import type { LLMModelDefinition } from "./llm-definitions";

export const LLM_MODELS: LLMModelDefinition[] = [
  { name: "claude-fable-5.1-max", provider: "anthropic", arenaScore: 1742, openrouterSlug: "anthropic/claude-fable-5.1" },
  { name: "claude-fable-5", provider: "anthropic", arenaScore: 1626, openrouterSlug: "anthropic/claude-fable-5" },
  { name: "conflict-model-max", provider: "openai", arenaScore: 900, openrouterSlug: "openai/conflict-a" },
  { name: "mai-code-2.1", provider: "other", arenaScore: 1717, openrouterStatus: "pending" },
  { name: "muse-wonder-full-max", provider: "meta", arenaScore: 1724, openrouterSlug: "meta/muse-wonder" },
  { name: "retired-max", provider: "anthropic", arenaScore: 1000, deprecated: true, openrouterSlug: "anthropic/claude-fable-5" },
];
`;
const CHAT_MODELS_TS = `import type { LLMModelDefinition } from "./llm-definitions";

export const CHAT_MODELS: LLMModelDefinition[] = [
  { name: "glm-5.2-max", provider: "zhipu", arenaScore: 1100, openrouterSlug: "z-ai/glm-5.2" },
  { name: "conflict-model-max", provider: "openai", arenaScore: 901, openrouterSlug: "openai/conflict-b" },
];
`;
const DEFAULT_CATALOG = [
  { id: "anthropic/claude-fable-5.1", pricing: { prompt: "0.00001", completion: "0.00005" } },
  { id: "anthropic/claude-fable-5.2", pricing: { prompt: "0.00001", completion: "0.00005" } },
  { id: "anthropic/claude-fable-5", pricing: { prompt: "0.00001", completion: "0.00005" } },
  { id: "google/gemini-3.5-flash", pricing: { prompt: "0.000001", completion: "0.000002" } },
  { id: "minimax/minimax-m4", pricing: { prompt: "0.0000008", completion: "0.0000031" } },
  { id: "z-ai/glm-5.2", pricing: { prompt: "0.0000014", completion: "0.0000044" } },
  { id: "thinkingmachines/inkling-2-small", pricing: { prompt: "0.000001", completion: "0.000002" } },
  // Both sides of the conflicting registry evidence are listed and priced, so only the conflict check can block them.
  { id: "openai/conflict-a", pricing: { prompt: "0.000001", completion: "0.000002" } },
  { id: "openai/conflict-b", pricing: { prompt: "0.000001", completion: "0.000002" } },
  // Priced and inferable, so only the reviewed pending list can make it pending.
  { id: "openai/pending-listed-model-max", pricing: { prompt: "0.000001", completion: "0.000002" } },
  // Priced, and registry evidence points here: the reviewed pending list must still win for the listed name.
  { id: "meta/muse-wonder", pricing: { prompt: "0.000001", completion: "0.000002" } },
];

function hfRow(modelName, organization, indexScore, category = "code", extra = {}) {
  return {
    model_name: modelName, organization, license: "Proprietary", index_score: indexScore,
    index_score_ci_lower: indexScore - 10, index_score_ci_upper: indexScore + 10,
    raw_score: null, raw_score_ci_lower: null, raw_score_ci_upper: null,
    session_count: 1000, rank: 1, category, leaderboard_publish_date: HF_DATE, ...extra,
  };
}

function hfPayload(rows, numRowsTotal = rows.length) {
  return { features: [], rows: rows.map((row, rowIndex) => ({ row_idx: rowIndex, row })), num_rows_total: numRowsTotal };
}

function filler(count, category = "code") {
  return Array.from({ length: count }, (_, index) => hfRow(`Filler Model ${index + 1} (Max)`, "openai", 500 + index, category));
}

function bootstrapRows() {
  return [
    hfRow("Claude Fable 5.1 (Max)", "anthropic", 1266.45),
    hfRow("Claude Fable 5.2 (Max)", "anthropic", 1494.21),
    hfRow("Claude Fable 5 (High)", "anthropic", 1199.1),
    hfRow("Gemini 3.5 Flash (Low)", "google", 1000.4),
    hfRow("MiniMax-M4", "minimax", 1232.7),
    hfRow("GLM-5.2 (Max)", "zai", 1112.2),
    hfRow("Inkling 2 Small", "thinky", 1129.7),
    hfRow("Ergo", "amazon", 1187.3),
    hfRow("Spark-X2.6", "synlan", 966.8),
    hfRow("Step 5 Preview", "stepfun", 1067.6),
    hfRow("Mystery Model", "acme", 900.2),
    hfRow("Conflict Model (Max)", "openai", 950.4),
    hfRow("Dup Model (High)", "openai", 1000.2),
    hfRow("Dup Model (High)", "openai", 1005.6),
    hfRow("Pending Listed Model (Max)", "openai", 1010.2),
    hfRow("Chat Only Model", "openai", 2000, "chat"),
    ...filler(8),
  ];
}

const BOOTSTRAP_OPTIONS = {
  overrides: { "Claude Fable 5.2 (Max)": "anthropic/claude-fable-5.2", "Inkling 2 Small": "thinkingmachines/inkling-2-small", "Step 5 Preview": "stepfun/step-5-preview" },
  pending: ["Spark-X2.6", "Pending Listed Model (Max)"],
  aliases: { "Claude Fable 5 (High)": "claude-fable-5" },
};

async function agentFixture(t, { leaderboard, rows = [], numRowsTotal, catalog = DEFAULT_CATALOG, overrides = {}, pending = [], aliases = {} }) {
  const dir = await mkdtemp(join(tmpdir(), "arena-agent-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "app/data"), { recursive: true });
  const files = { hf: join(dir, "hf.json"), openrouter: join(dir, "openrouter.json"), overrides: join(dir, "overrides.json"), pending: join(dir, "pending.json"), aliases: join(dir, "aliases.json") };
  await Promise.all([
    writeFile(join(dir, "app/data/llm-models.ts"), LLM_MODELS_TS),
    writeFile(join(dir, "app/data/chat-models.ts"), CHAT_MODELS_TS),
    writeFile(files.hf, JSON.stringify(hfPayload(rows, numRowsTotal))),
    writeFile(files.openrouter, JSON.stringify({ data: catalog })),
    writeFile(files.overrides, JSON.stringify(overrides)),
    writeFile(files.pending, JSON.stringify(pending)),
    writeFile(files.aliases, JSON.stringify(aliases)),
  ]);
  const target = join(dir, "app/data", AGENT_TARGETS[leaderboard]);
  const base = [script, "--leaderboard", leaderboard, "--repo", dir, "--openrouter-json", files.openrouter, "--slug-overrides", files.overrides, "--openrouter-pending", files.pending, "--aliases", files.aliases];
  return {
    dir, target, files, base,
    run: (...args) => spawnSync(process.execPath, [...base, "--hf-json", files.hf, ...args], { encoding: "utf8" }),
    setRows: (newRows) => writeFile(files.hf, JSON.stringify(hfPayload(newRows))),
  };
}

function runAsync(args, env = {}) {
  return new Promise((resolveRun) => {
    execFile(process.execPath, args, { encoding: "utf8", env: { ...process.env, ...env } }, (error, stdout, stderr) => {
      resolveRun({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

const entryLines = (source) => source.split("\n").filter((line) => line.startsWith("  { name: "));

function entryLine(source, name) {
  const lines = entryLines(source).filter((line) => line.startsWith(`  { name: ${JSON.stringify(name)},`));
  assert.equal(lines.length, 1, `expected exactly one entry named ${name}`);
  return lines[0];
}

test("agent-code bootstraps a missing registry: exact header, reuse/override/pending states, category filter, dedupe", async (t) => {
  const f = await agentFixture(t, { leaderboard: "agent-code", rows: bootstrapRows(), ...BOOTSTRAP_OPTIONS });
  const dry = f.run();
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /is missing or has no entries; --write will create it/);
  await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });

  const write = f.run("--write");
  assert.equal(write.status, 0, write.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.match(updated, /^import type \{ LLMModelDefinition \} from "\.\/llm-definitions";\n\n\/\*\* Agent Coding Index snapshot: 2026-12-03\. \*\/\nexport const AGENT_CODE_MODELS: LLMModelDefinition\[\] = \[\n/);
  assert.match(updated, /\n\];\nexport const AGENT_CODE_SNAPSHOT_DATE = "2026-12-03";\n$/);

  const lines = entryLines(updated);
  assert.equal(lines.length, 22, "category rows only, deduped by model_name");
  const scores = lines.map((line) => Number(line.match(/arenaScore: (\d+)/)[1]));
  assert.deepEqual(scores, [...scores].sort((left, right) => right - left), "entries sorted by arenaScore descending");
  assert.doesNotMatch(updated, /chat-only-model/);
  assert.doesNotMatch(updated, /deprecated/, "agent entries never carry the deprecated flag");
  assert.equal(lines.filter((line) => line.includes('name: "dup-model-high"')).length, 1);
  assert.match(entryLine(updated, "dup-model-high"), /arenaScore: 1006,/);

  // Reuse from llm-models.ts, reuse through the alias-mapped name, and reuse from chat-models.ts with zai -> zhipu.
  assert.match(entryLine(updated, "claude-fable-5.1-max"), /provider: "anthropic", arenaScore: 1266, openrouterSlug: "anthropic\/claude-fable-5.1" \},$/);
  assert.match(entryLine(updated, "claude-fable-5"), /arenaScore: 1199, openrouterSlug: "anthropic\/claude-fable-5" \},$/);
  assert.match(entryLine(updated, "glm-5.2-max"), /provider: "zhipu", arenaScore: 1112, openrouterSlug: "z-ai\/glm-5.2" \},$/);
  // Reviewed override, inferred namespace (Gemini effort suffix stripped), and an unknown organization mapped to other.
  assert.match(entryLine(updated, "claude-fable-5.2-max"), /arenaScore: 1494, openrouterSlug: "anthropic\/claude-fable-5.2" \},$/);
  assert.match(entryLine(updated, "inkling-2-small"), /provider: "other", arenaScore: 1130, openrouterSlug: "thinkingmachines\/inkling-2-small" \},$/);
  assert.match(entryLine(updated, "gemini-3.5-flash-low"), /provider: "google", arenaScore: 1000, openrouterSlug: "google\/gemini-3.5-flash" \},$/);
  assert.match(entryLine(updated, "minimax-m4"), /provider: "minimax", arenaScore: 1233, openrouterSlug: "minimax\/minimax-m4" \},$/);
  // Pending states: reviewed list, failed override, conflicting evidence, failed inference, and organization-less namespaces.
  for (const name of ["spark-x2.6", "pending-listed-model-max", "step-5-preview", "conflict-model-max", "ergo", "mystery-model", "dup-model-high"]) {
    const line = entryLine(updated, name);
    assert.match(line, /openrouterStatus: "pending" \},$/, name);
    assert.doesNotMatch(line, /openrouterSlug/, `${name} must not carry a guessed slug`);
  }
  assert.match(entryLine(updated, "ergo"), /provider: "other", arenaScore: 1187, openrouterStatus: "pending" \},$/);
  assert.match(entryLine(updated, "mystery-model"), /provider: "other"/);

  const listed = [...updated.matchAll(/openrouterStatus: "pending"/g)].length;
  assert.equal(listed, 15);
  assert.match(write.stdout, /reused=3/);
  assert.match(write.stdout, /reviewed override=2/);
  assert.match(write.stdout, /inferred=2/);
  assert.match(write.stdout, /pending=15/);

  // Idempotence: a second dry run changes nothing, and a second write leaves the bytes unchanged.
  const again = f.run();
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Changed scores: 0/);
  assert.match(again.stdout, /New models: 0/);
  const rewrite = f.run("--write");
  assert.equal(rewrite.status, 0, rewrite.stderr);
  assert.equal(await readFile(f.target, "utf8"), updated);
});

test("agent listings: reviewed pending list beats registry slugs; source deprecated entries supply slugs but never the flag", async (t) => {
  const f = await agentFixture(t, {
    leaderboard: "agent-code",
    rows: [
      hfRow("Muse Wonder Full (Max)", "meta", 1210.4),
      hfRow("Retired (Max)", "anthropic", 1000.4),
      ...filler(20),
    ],
    pending: ["Muse Wonder Full (Max)"],
  });
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.match(entryLine(updated, "muse-wonder-full-max"), /provider: "meta", arenaScore: 1210, openrouterStatus: "pending" \},$/);
  assert.doesNotMatch(entryLine(updated, "muse-wonder-full-max"), /openrouterSlug|meta\/muse-wonder/);
  assert.match(result.stdout, /reviewed openrouter-pending\.json \(takes precedence over registry evidence: llm-models\.ts "muse-wonder-full-max" => meta\/muse-wonder\)/);
  assert.match(entryLine(updated, "retired-max"), /provider: "anthropic", arenaScore: 1000, openrouterSlug: "anthropic\/claude-fable-5" \},$/);
  assert.doesNotMatch(updated, /deprecated/);
});

test("agent-chat bootstraps AGENT_CHAT_MODELS from chat rows only", async (t) => {
  const f = await agentFixture(t, {
    leaderboard: "agent-chat",
    rows: [
      hfRow("Claude Opus 5.5 (Max)", "anthropic", 1371.6, "chat"),
      hfRow("GLM-5.2 (Max)", "zai", 1053.4, "chat"),
      hfRow("Code Only Model", "openai", 1400, "code"),
      ...filler(20, "chat"),
    ],
  });
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.match(updated, /\/\*\* Agent Chat Index snapshot: 2026-12-03\. \*\//);
  assert.match(updated, /export const AGENT_CHAT_MODELS: LLMModelDefinition\[\] = \[/);
  assert.match(updated, /export const AGENT_CHAT_SNAPSHOT_DATE = "2026-12-03";/);
  assert.equal(entryLines(updated).length, 22);
  assert.doesNotMatch(updated, /code-only-model/);
  assert.match(entryLine(updated, "glm-5.2-max"), /provider: "zhipu", arenaScore: 1053, openrouterSlug: "z-ai\/glm-5.2" \},$/);
  assert.match(entryLine(updated, "claude-opus-5.5-max"), /openrouterStatus: "pending" \},$/);
  const again = f.run("--write");
  assert.equal(again.status, 0, again.stderr);
  assert.equal(await readFile(f.target, "utf8"), updated);
});

test("agent-code regenerates an existing registry that has no parseable entries", async (t) => {
  const f = await agentFixture(t, { leaderboard: "agent-code", rows: filler(20) });
  await writeFile(f.target, "export const AGENT_CODE_MODELS: LLMModelDefinition[] = [];\n");
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.equal(entryLines(updated).length, 20);
  assert.match(updated, /export const AGENT_CODE_SNAPSHOT_DATE = "2026-12-03";/);
});

test("agent refresh updates scores and snapshot markers while keeping slugs, pending states, and descending order", async (t) => {
  const f = await agentFixture(t, { leaderboard: "agent-code", rows: bootstrapRows(), ...BOOTSTRAP_OPTIONS });
  assert.equal(f.run("--write").status, 0);
  const before = await readFile(f.target, "utf8");
  await f.setRows(bootstrapRows().map((row) => ({ ...row, leaderboard_publish_date: "2026-12-04", ...(row.model_name === "MiniMax-M4" ? { index_score: 1300.2 } : {}) })));
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Changed scores: 1/);
  assert.match(result.stdout, /minimax-m4: 1233 -> 1300/);
  const after = await readFile(f.target, "utf8");
  assert.notEqual(after, before);
  assert.match(after, /\/\*\* Agent Coding Index snapshot: 2026-12-04\. \*\//);
  assert.match(after, /export const AGENT_CODE_SNAPSHOT_DATE = "2026-12-04";/);
  assert.match(entryLine(after, "minimax-m4"), /arenaScore: 1300, openrouterSlug: "minimax\/minimax-m4" \},$/);
  assert.match(entryLine(after, "spark-x2.6"), /openrouterStatus: "pending" \},$/);
  assert.equal(entryLines(after)[1], entryLine(after, "minimax-m4"));
});

test("agent write is blocked when an existing listed entry no longer validates", async (t) => {
  const f = await agentFixture(t, { leaderboard: "agent-code", rows: bootstrapRows(), ...BOOTSTRAP_OPTIONS });
  assert.equal(f.run("--write").status, 0);
  const good = await readFile(f.target, "utf8");
  const broken = good.replace('openrouterSlug: "anthropic/claude-fable-5.1"', 'openrouterSlug: "anthropic/missing"');
  await writeFile(f.target, broken);
  const result = f.run("--write");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /BLOCKED: claude-fable-5\.1-max \[anthropic\/missing\]: ID missing from OpenRouter catalog/);
  assert.equal(await readFile(f.target, "utf8"), broken);
});

test("agent-code refuses fewer than 20 category rows and writes nothing", async (t) => {
  const f = await agentFixture(t, { leaderboard: "agent-code", rows: filler(19) });
  const result = f.run("--write");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Parsed only 19 code rows; expected at least 20/);
  await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });
});

test("agent-code rejects an incomplete saved payload and rows that disagree on publish date", async (t) => {
  const incomplete = await agentFixture(t, { leaderboard: "agent-code", rows: filler(25), numRowsTotal: 30 });
  const short = incomplete.run("--write");
  assert.equal(short.status, 1);
  assert.match(short.stderr, /Incomplete Hugging Face payload: 25 of 30 rows present/);

  const mixed = await agentFixture(t, { leaderboard: "agent-code", rows: [...filler(20), hfRow("Other Date Model", "openai", 1, "code", { leaderboard_publish_date: "2026-12-02" })] });
  const dates = mixed.run("--write");
  assert.equal(dates.status, 1);
  assert.match(dates.stderr, /Expected one leaderboard_publish_date across code rows, found 2/);
});

test("agent boards reject flags that belong to other sources, and Arena boards reject --hf-json", async (t) => {
  const agent = await agentFixture(t, { leaderboard: "agent-code", rows: filler(20) });
  for (const [args, pattern] of [
    [["--html", join(agent.dir, "page.html")], /--html applies only to code and chat/],
    [["--url", "https://example.invalid/leaderboard"], /--url applies only to code and chat/],
    [["--deprecated-models", agent.files.pending], /--deprecated-models does not apply to agent-code/],
  ]) {
    const result = agent.run(...args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, pattern);
  }
  const arena = await fixture(t, { leaderboard: "code" });
  const misuse = arena.run("--hf-json", join(arena.dir, "rows.json"));
  assert.equal(misuse.status, 1);
  assert.match(misuse.stderr, /--hf-json applies only to agent-code and agent-chat/);
  const unknown = spawnSync(process.execPath, [script, "--leaderboard", "bogus"], { encoding: "utf8" });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Expected one of: code, chat, agent-code, agent-chat/);
});

test("agent-code pages through every Hugging Face row, filters by category, and reports HTTP failures without writing", async (t) => {
  const all = [...Array.from({ length: 105 }, (_, index) => hfRow(`Paged Model ${index + 1} (Max)`, "openai", 1000 + index)), hfRow("Paged Chat Model", "openai", 2000, "chat")];
  const requests = [];
  const pageServer = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const category = (url.searchParams.get("where") ?? "").match(/'(\w+)'/)?.[1];
    const offset = Number(url.searchParams.get("offset"));
    const length = Number(url.searchParams.get("length"));
    requests.push({ category, offset, length });
    const matching = all.filter((row) => row.category === category);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ features: [], rows: matching.slice(offset, offset + Math.min(length, 100)).map((row, index) => ({ row_idx: offset + index, row })), num_rows_total: matching.length }));
  });
  const failingServer = createServer((_request, response) => { response.statusCode = 503; response.end("unavailable"); });
  await Promise.all([pageServer, failingServer].map((server) => new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen))));
  t.after(() => { for (const server of [pageServer, failingServer]) { server.closeAllConnections?.(); server.close(); } });
  const f = await agentFixture(t, { leaderboard: "agent-code" });

  const failed = await runAsync([...f.base, "--write"], { ARENA_UPDATER_HF_FILTER_URL: `http://127.0.0.1:${failingServer.address().port}/filter` });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Hugging Face datasets server returned HTTP 503/);
  await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });

  const paged = await runAsync([...f.base, "--write"], { ARENA_UPDATER_HF_FILTER_URL: `http://127.0.0.1:${pageServer.address().port}/filter` });
  assert.equal(paged.status, 0, paged.stderr);
  assert.deepEqual(requests, [{ category: "code", offset: 0, length: 100 }, { category: "code", offset: 100, length: 100 }, { category: "overall", offset: 0, length: 100 }]);
  assert.match(paged.stdout, /Hugging Face rows: 105 total, 105 in category code/);
  assert.equal(entryLines(await readFile(f.target, "utf8")).length, 105);
});
