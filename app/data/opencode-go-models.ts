import type { LLMModel } from "./llm-definitions";

/**
 * OpenCode Go subscription catalog.
 *
 * Snapshot: 2026-12-05, taken from the public model list endpoint
 * `https://opencode.ai/inference/go/v1/models` (entries with `type: "chat"`).
 * OpenCode Go is a paid plan that serves a curated set of models; the list
 * changes over time, so refresh it when the plan changes.
 *
 * `openrouterSlugs` holds the OpenRouter slugs used by this repo's registries
 * that serve the same model. The Go endpoint reports an upstream `canonical_id`
 * whose vendor namespace often differs from OpenRouter's (for example
 * `zhipuai/glm-5.3` vs `z-ai/glm-5.3`), so the slugs are listed explicitly
 * instead of being derived. An empty list means the model has no matching
 * OpenRouter listing in this repo.
 */
export interface OpenCodeGoModel {
  /** Model id as used by the plan (`opencode-go/<id>`). */
  id: string;
  /** Display name reported by the plan. */
  name: string;
  /** OpenRouter slugs in this repo that serve the same model. */
  openrouterSlugs: readonly string[];
}

export const OPENCODE_GO_MODELS: readonly OpenCodeGoModel[] = [
  { id: "glm-5.4", name: "GLM-5.4", openrouterSlugs: ["z-ai/glm-5.4"] },
  { id: "glm-5.3", name: "GLM-5.3", openrouterSlugs: ["z-ai/glm-5.3"] },
  { id: "glm-5.3-flash", name: "GLM-5.3-Flash", openrouterSlugs: ["z-ai/glm-5.3-flash"] },
  { id: "minimax-m4", name: "MiniMax M4", openrouterSlugs: ["minimax/minimax-m4"] },
  { id: "minimax-m3.1-flash", name: "MiniMax M3.1 Flash", openrouterSlugs: ["minimax/minimax-m3.1-flash"] },
  { id: "minimax-m3", name: "MiniMax-M3", openrouterSlugs: ["minimax/minimax-m3"] },
  { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", openrouterSlugs: ["moonshotai/kimi-k3.1-pro"] },
  { id: "kimi-k3", name: "Kimi K3", openrouterSlugs: ["moonshotai/kimi-k3"] },
  { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash 1017", openrouterSlugs: ["deepseek/deepseek-v4.1-flash-1017"] },
  // Go serves the undated V4 Pro; `deepseek-v4-pro-0813` is a different snapshot.
  { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", openrouterSlugs: ["deepseek/deepseek-v4-pro"] },
  { id: "qwen4-max", name: "Qwen4 Max", openrouterSlugs: ["qwen/qwen4-max"] },
  // OpenRouter only lists Qwen3.8 Max under its dated snapshot slug.
  { id: "qwen3.8-max", name: "Qwen3.8 Max", openrouterSlugs: ["qwen/qwen3.8-max-0902"] },
  { id: "qwen3.8-flash", name: "Qwen3.8 Flash", openrouterSlugs: ["qwen/qwen3.8-flash"] },
  { id: "qwen3.7-plus", name: "Qwen3.7 Plus", openrouterSlugs: ["qwen/qwen3.7-plus"] },
  { id: "mimo-v2.6-pro", name: "MiMo-V2.6-Pro", openrouterSlugs: ["xiaomi/mimo-v2.6-pro"] },
  { id: "mimo-v2.6-flash", name: "MiMo-V2.6-Flash", openrouterSlugs: ["xiaomi/mimo-v2.6-flash"] },
  { id: "hy4", name: "Hy4", openrouterSlugs: ["tencent/hy4"] },
  { id: "hy4-preview", name: "Hy4 preview", openrouterSlugs: ["tencent/hy4-preview"] },
  { id: "hy4-flash", name: "Hy4 flash", openrouterSlugs: ["tencent/hy4-flash"] },
  { id: "hy3", name: "Hy3", openrouterSlugs: ["tencent/hy3"] },
  { id: "grok-4.7", name: "Grok 4.7", openrouterSlugs: ["x-ai/grok-4.7"] },
  { id: "gpt-6-luna", name: "GPT-6 Luna", openrouterSlugs: ["openai/gpt-6-luna"] },
  { id: "gpt-5.6-luna", name: "GPT-5.6 Luna", openrouterSlugs: ["openai/gpt-5.6-luna"] },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", openrouterSlugs: ["anthropic/claude-haiku-5.5"] },
  { id: "gemini-4-argon", name: "Gemini 4 Argon", openrouterSlugs: ["google/gemini-4-argon"] },
  // Go serves the Contributor tier of these Meta models (same weights, training-opt-in pricing).
  { id: "muse-spark-1.3-contributor", name: "Muse Spark 1.3 Contributor", openrouterSlugs: ["meta/muse-spark-1.3"] },
  { id: "muse-spark-1.2-contributor", name: "Muse Spark 1.2 Contributor", openrouterSlugs: ["meta/muse-spark-1.2"] },
  // No OpenRouter listing in this repo: `step-5-preview` is a different model.
  { id: "step-5", name: "Step 5", openrouterSlugs: [] },
  { id: "longcat-2.5", name: "LongCat-2.5", openrouterSlugs: [] },
  { id: "beam-contributor", name: "Beam Contributor", openrouterSlugs: [] },
  { id: "iceman-contributor-free", name: "Iceman Contributor Free", openrouterSlugs: [] },
];

const OPENCODE_GO_SLUGS = new Set(
  OPENCODE_GO_MODELS.flatMap((model) => model.openrouterSlugs),
);

/**
 * Whether a registry model is served by the OpenCode Go plan.
 * Models without an OpenRouter slug (OpenRouter-pending) never match.
 */
export function isOpenCodeGoModel(
  model: Pick<LLMModel, "openrouterSlug">,
): boolean {
  return (
    model.openrouterSlug != null && OPENCODE_GO_SLUGS.has(model.openrouterSlug)
  );
}
