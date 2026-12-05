import type { LLMModel } from "./llm-definitions";

/**
 * OpenCode Go subscription catalog — canonical model ids.
 *
 * Model identity comes from models.dev's `canonical_model_id` (the same value
 * the Go public list endpoint reports as `canonical_id`), **not** from
 * OpenRouter slugs. This keeps plan membership independent of any OpenRouter
 * listing and lets the filter match registry entries by `LLMModel.canonicalId`.
 *
 * Snapshot: 2026-12-05, taken from the public model list endpoint
 * `https://opencode.ai/inference/go/v1/models` (entries with `type: "chat"`
 * and a non-empty `canonical_id`). The plan changes over time, so refresh this
 * when it does; at runtime the live list (and models.dev) are preferred.
 *
 * Two chat entries served by the plan have no canonical id — `step-5` and
 * `iceman-contributor-free` — so they cannot be matched by id and are omitted.
 * (`step-5` is a different model from `stepfun/step-5-preview`, which is not
 * part of the plan.)
 */
export const OPENCODE_GO_CANONICAL_IDS: readonly string[] = [
  "alibaba/qwen3.7-plus",
  "alibaba/qwen3.8-flash",
  "alibaba/qwen3.8-max",
  "alibaba/qwen4-max",
  "anthropic/claude-haiku-5-5",
  "deepseek/deepseek-v4-pro",
  "deepseek/deepseek-v4.1-flash-1017",
  "google/gemini-4-argon",
  "meituan/longcat-2.5",
  "meta/muse-spark-1.2",
  "meta/muse-spark-1.3",
  "minimax/MiniMax-M3",
  "minimax/MiniMax-M3.1-Flash",
  "minimax/MiniMax-M4",
  "moonshotai/kimi-k3",
  "moonshotai/kimi-k3.1-pro",
  "openai/gpt-5.6-luna",
  "openai/gpt-6-luna",
  "reflection/beam-1.0-501b-a23b",
  "tencent/hy3",
  "tencent/hy4",
  "tencent/hy4-flash",
  "tencent/hy4-preview",
  "xai/grok-4.7",
  "xiaomi/mimo-v2.6-flash",
  "xiaomi/mimo-v2.6-pro",
  "zhipuai/glm-5.3",
  "zhipuai/glm-5.3-flash",
  "zhipuai/glm-5.4",
];

/**
 * Canonical ids that models.dev tracks as distinct snapshots but that are the
 * same model as served by the plan. Key = canonical id in the snapshot/live Go
 * data; value = additional registry `canonicalId` values that should match.
 *
 * Deliberately narrow: only the dated Qwen3.8 Max snapshot is aliased. The
 * undated DeepSeek V4 Pro / V4.1 Flash 1017 ids stay strict, matching the
 * previous slug-table behaviour.
 */
export const OPENCODE_GO_CANONICAL_ID_ALIASES: Readonly<
  Record<string, readonly string[]>
> = {
  "alibaba/qwen3.8-max": ["alibaba/qwen3.8-max-0902"],
};

/** Every canonical id this catalog can match, aliases expanded. */
function matchableCanonicalIds(): Set<string> {
  const ids = new Set<string>();
  for (const canonicalId of OPENCODE_GO_CANONICAL_IDS) {
    ids.add(canonicalId);
    for (const alias of OPENCODE_GO_CANONICAL_ID_ALIASES[canonicalId] ?? []) {
      ids.add(alias);
    }
  }
  return ids;
}

const OPENCODE_GO_CANONICAL_ID_SET = matchableCanonicalIds();

/**
 * Whether a registry model is served by the OpenCode Go plan, matched by
 * models.dev canonical id. Models without a canonical id never match.
 */
export function isOpenCodeGoModel(
  model: Pick<LLMModel, "canonicalId">,
): boolean {
  return (
    model.canonicalId != null &&
    OPENCODE_GO_CANONICAL_ID_SET.has(model.canonicalId)
  );
}
