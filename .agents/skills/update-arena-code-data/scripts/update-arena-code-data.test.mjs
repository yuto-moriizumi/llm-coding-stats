import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { execFile, spawnSync } from "node:child_process";

const script = fileURLToPath(new URL("./update-arena-code-data.mjs", import.meta.url));

// Agent leaderboards read Hugging Face datasets-server rows; tests run offline through --hf-json.
const AGENT_TARGETS = { "agent-code": "agent-code-models.ts", "agent-chat": "agent-chat-models.ts" };
const HF_DATE = "2026-12-03";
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
  aliases: { "Claude Fable 5 (High)": "claude-fable-5" },
  goCanonical: { "MiniMax-M4": "minimax/MiniMax-M4" },
};

async function agentFixture(t, { leaderboard, rows = [], numRowsTotal, aliases = {}, goCanonical = {}, reviewAll = true }) {
  const dir = await mkdtemp(join(tmpdir(), "arena-agent-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "app/data"), { recursive: true });
  const files = { hf: join(dir, "hf.json"), aliases: join(dir, "aliases.json"), canonical: join(dir, "canonical.json") };
  const decisions = { ...(reviewAll ? Object.fromEntries(rows.map((row, index) => [row.model_name, `test/model-${index}`])) : {}), ...goCanonical };
  await Promise.all([
    writeFile(files.hf, JSON.stringify(hfPayload(rows, numRowsTotal))),
    writeFile(files.aliases, JSON.stringify(aliases)),
    writeFile(files.canonical, JSON.stringify(decisions)),
  ]);
  const target = join(dir, "app/data", AGENT_TARGETS[leaderboard]);
  const base = [script, "--leaderboard", leaderboard, "--repo", dir, "--aliases", files.aliases, "--go-canonical", files.canonical];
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

test("agent-code bootstraps a missing registry: exact header, category filter, dedupe", async (t) => {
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
  assert.match(entryLine(updated, "dup-model-high"), /arenaScore: 1006, canonicalId: "test\/model-\d+" /);
  for (const line of lines) assert.match(line, /canonicalId: "[^"]+"/);

  assert.match(entryLine(updated, "claude-fable-5.1-max"), /provider: "anthropic", arenaScore: 1266/);
  assert.match(entryLine(updated, "claude-fable-5"), /arenaScore: 1199/);
  assert.match(entryLine(updated, "glm-5.2-max"), /provider: "zhipu", arenaScore: 1112/);
  assert.match(entryLine(updated, "inkling-2-small"), /provider: "other", arenaScore: 1130/);
  assert.match(entryLine(updated, "gemini-3.5-flash-low"), /provider: "google", arenaScore: 1000/);
  assert.match(entryLine(updated, "minimax-m4"), /arenaScore: 1233, canonicalId: "minimax\/MiniMax-M4"/);
  assert.match(write.stdout, /Canonical identity: 22 attached, 0 unreviewed/);

  // Idempotence: a second dry run changes nothing, and a second write leaves the bytes unchanged.
  const again = f.run();
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Changed scores: 0/);
  assert.match(again.stdout, /New models: 0/);
  const rewrite = f.run("--write");
  assert.equal(rewrite.status, 0, rewrite.stderr);
  assert.equal(await readFile(f.target, "utf8"), updated);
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
    goCanonical: { "GLM-5.2 (Max)": "zhipuai/glm-5.2" },
  });
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  const updated = await readFile(f.target, "utf8");
  assert.match(updated, /\/\*\* Agent Chat Index snapshot: 2026-12-03\. \*\//);
  assert.match(updated, /export const AGENT_CHAT_MODELS: LLMModelDefinition\[\] = \[/);
  assert.match(updated, /export const AGENT_CHAT_SNAPSHOT_DATE = "2026-12-03";/);
  assert.equal(entryLines(updated).length, 22);
  assert.doesNotMatch(updated, /code-only-model/);
  assert.match(entryLine(updated, "glm-5.2-max"), /provider: "zhipu", arenaScore: 1053, canonicalId: "zhipuai\/glm-5.2" \},$/);
  assert.match(entryLine(updated, "claude-opus-5.5-max"), /arenaScore: 1372, canonicalId: "test\/model-0" \},$/);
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

test("agent refresh updates scores and snapshot markers while keeping canonical IDs and descending order", async (t) => {
  const f = await agentFixture(t, { leaderboard: "agent-code", rows: bootstrapRows(), ...BOOTSTRAP_OPTIONS });
  assert.equal(f.run("--write").status, 0);
  const seeded = await readFile(f.target, "utf8");
  const before = seeded.replace(', canonicalId: "test/model-8"', "");
  await writeFile(f.target, before);
  await f.setRows(bootstrapRows().map((row) => ({ ...row, leaderboard_publish_date: "2026-12-04", ...(row.model_name === "MiniMax-M4" ? { index_score: 1300.2 } : {}) })));
  const result = f.run("--write");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Changed scores: 1/);
  assert.match(result.stdout, /minimax-m4: 1233 -> 1300/);
  const after = await readFile(f.target, "utf8");
  assert.notEqual(after, before);
  assert.match(after, /\/\*\* Agent Coding Index snapshot: 2026-12-04\. \*\//);
  assert.match(after, /export const AGENT_CODE_SNAPSHOT_DATE = "2026-12-04";/);
  assert.match(entryLine(after, "minimax-m4"), /arenaScore: 1300, canonicalId: "minimax\/MiniMax-M4" \},$/);
  assert.match(entryLine(after, "spark-x2.6"), /arenaScore: 967 \},$/);
  assert.equal(entryLines(after)[1], entryLine(after, "minimax-m4"));
});

test("new models require a reviewed canonical decision before writing", async (t) => {
  const rows = [hfRow("Fresh Model (Max)", "openai", 1500.2), ...filler(20)];
  const decisions = Object.fromEntries(filler(20).map((row, index) => [row.model_name, `test/model-${index}`]));
  const f = await agentFixture(t, { leaderboard: "agent-code", rows, goCanonical: decisions, reviewAll: false });
  const result = f.run("--write");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /New models lack a reviewed canonical identity decision \(Fresh Model \(Max\)\)/);
  await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });
  await writeFile(f.files.canonical, JSON.stringify({ ...decisions, "Fresh Model (Max)": null }));
  await writeFile(f.files.canonical, JSON.stringify({ ...decisions, "Fresh Model (Max)": "   " }));
  assert.equal(f.run("--write").status, 1);
  await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });
  await writeFile(f.files.canonical, JSON.stringify({ ...decisions, "Fresh Model (Max)": null }));
  assert.equal(f.run("--write").status, 1);
  await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });
  await writeFile(f.files.canonical, JSON.stringify({ ...decisions, "Fresh Model (Max)": "test/fresh" }));
  assert.equal(f.run("--write").status, 0);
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

test("agent boards reject flags from the retired Arena HTML path; retired Code/Chat leaderboards are rejected", async (t) => {
  const agent = await agentFixture(t, { leaderboard: "agent-code", rows: filler(20) });
  for (const [args, pattern] of [
    [["--html", join(agent.dir, "page.html")], /Unknown argument: --html/],
    [["--url", "https://example.invalid/leaderboard"], /Unknown argument: --url/],
    [["--deprecated-models", agent.files.aliases], /Unknown argument: --deprecated-models/],
  ]) {
    const result = agent.run(...args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, pattern);
  }
  for (const retired of ["code", "chat"]) {
    const result = spawnSync(process.execPath, [script, "--leaderboard", retired], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`The ${retired} leaderboard was retired`));
  }
  const unknown = spawnSync(process.execPath, [script, "--leaderboard", "bogus"], { encoding: "utf8" });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Expected one of: agent-code, agent-chat/);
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
  const f = await agentFixture(t, { leaderboard: "agent-code", rows: all });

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

test("invalid scores and dates fail without writing", async (t) => {
  for (const [extra, pattern] of [
    [{ index_score: null }, /index_score must be a finite number/],
    [{ leaderboard_publish_date: "not-a-date" }, /Invalid leaderboard_publish_date/],
  ]) {
    const rows = filler(20).map((row) => ({ ...row, ...extra }));
    const f = await agentFixture(t, { leaderboard: "agent-code", rows });
    const result = f.run("--write");
    assert.equal(result.status, 1);
    assert.match(result.stderr, pattern);
    await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });
  }
});

test("duplicate aliases for new entries are rejected without writing", async (t) => {
  const rows = [...filler(20), hfRow("First Name", "openai", 1500), hfRow("Second Name", "openai", 1400)];
  const f = await agentFixture(t, { leaderboard: "agent-code", rows, aliases: { "First Name": "same-name", "Second Name": "same-name" } });
  const result = f.run("--write");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Multiple Arena models resolve to new repository model "same-name"/);
  await assert.rejects(readFile(f.target, "utf8"), { code: "ENOENT" });
});

test("live costs are added, updated and cleared while canonical metadata is preserved", async (t) => {
  const rows = filler(20);
  let costs = [{ model_name: rows[0].model_name, cost_per_task_p50: 1.25 }, { model_name: rows[1].model_name, cost_per_task_p50: 2.5 }];
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    const data = url.searchParams.get("config") === "agent" ? costs : rows;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(hfPayload(data)));
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const f = await agentFixture(t, { leaderboard: "agent-code", rows, goCanonical: { [rows[0].model_name]: "openai/example" } });
  const env = { ARENA_UPDATER_HF_FILTER_URL: `http://127.0.0.1:${server.address().port}/filter` };
  const first = await runAsync([...f.base, "--write"], env);
  assert.equal(first.status, 0, first.stderr);
  let source = await readFile(f.target, "utf8");
  assert.match(entryLine(source, "filler-model-1-max"), /canonicalId: "openai\/example", costPerTask: 1.25/);
  assert.match(entryLine(source, "filler-model-2-max"), /costPerTask: 2.5/);
  costs = [{ model_name: rows[0].model_name, cost_per_task_p50: 3.75 }, { model_name: rows[1].model_name, cost_per_task_p50: null }];
  const second = await runAsync([...f.base, "--write"], env);
  assert.equal(second.status, 0, second.stderr);
  source = await readFile(f.target, "utf8");
  assert.match(entryLine(source, "filler-model-1-max"), /canonicalId: "openai\/example", costPerTask: 3.75/);
  assert.doesNotMatch(entryLine(source, "filler-model-2-max"), /costPerTask/);
});
