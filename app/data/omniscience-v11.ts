/**
 * AA-Omniscience v1.1 Net Score snapshot (-100 to 100, higher is better).
 * Source: https://artificialanalysis.ai/evaluations/omniscience (snapshot 2026-12-07).
 * Keys are the model `name` values in agent-code-models.ts / agent-chat-models.ts.
 * Only exact model + effort matches are included; models absent from AA's list are omitted.
 */
export const OMNISCIENCE_V11_SNAPSHOT_DATE = "2026-12-07";

export const OMNISCIENCE_V11_NET_SCORES: Record<string, number> = {
  "claude-fable-5.2-max": 66.77,
  "gemini-4-neon-xhigh": 54.77,
  "gemini-4-carbon-high": 53.5,
  "gpt-6.2-astra-max": 50,
  "claude-opus-5.5-max": 48.13,
  "gemini-4-hydrogen-xhigh": 46.27,
  "gpt-6.2-sol-max": 40.37,
  "claude-sonnet-5.5-max": 30.47,
  "claude-haiku-5.5-high": 5,
  "gpt-6.1-terra-max": 29.57,
  "muse-wonder-full-max": 30.6,
  "kimi-k3.1-pro-max": 29.87,
  "grok-4.7-xhigh": 31.23,
  "qwen4-max-xhigh": 27.7,
  "muse-wonder-max": 25.1,
  "ergo": 19.07,
  "glm-5.4-max": 17.2,
  "glm-5.3-max": 6,
  "mimo-v2.6-pro": -4,
  "minimax-m4": 16.4,
  "inkling-2-small": 16.1,
  "muse-ember-max": 7.37,
  "hy4": 5.4,
  "mistral-large-4": 5.13,
  "deepseek-v4.1-flash-20261017-max": 0.9,
  "beam-1.0-501b-a23b": 2.33,
  "nvidia-nemotron-3.5-super-vl-120b-a12b-nvfp4": -2.87,
  "gpt-6-luna-max": -8.27,
  "gpt-6-luna-medium": -14,
  "gpt-6-luna-low": -18,
};
