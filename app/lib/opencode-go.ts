// OpenCode Go plan catalog — live canonical model ids with a fallback chain

import {
  OPENCODE_GO_CANONICAL_ID_ALIASES,
  OPENCODE_GO_CANONICAL_IDS,
} from "../data/opencode-go-models";

// OpenCode Go の公開モデル一覧エンドポイント（認証不要）。
const OPENCODE_GO_MODELS_URL = "https://opencode.ai/inference/go/v1/models";

// models.dev の全プロバイダ・全モデル一覧（認証不要、約6.7MB）。
const MODELS_DEV_URL = "https://models.dev/api.json";

/** ライブのモデル一覧レスポンスの最小限の形 */
interface GoModelsResponse {
  data?: unknown;
}

/** models.dev のプロバイダエントリの最小限の形 */
interface ModelsDevProvider {
  models?: Record<string, { canonical_model_id?: unknown; status?: unknown }>;
}

/**
 * OpenCode Go プランのカタログ。
 *
 * プランが提供するモデルを models.dev の canonical id で表す。取得元は
 * 公式リスト → models.dev → チェックイン済みスナップショットの順。
 */
export interface OpenCodeGoCatalog {
  /** Canonical model ids served by the plan, aliases already expanded. */
  canonicalIds: string[];
  /** Which source produced `canonicalIds`. */
  source: "opencode" | "models.dev" | "snapshot";
}

/**
 * エイリアスを展開し、重複を除いた canonical id を定義順で返す。
 * クライアント側は集合の membership 判定だけで済む。
 */
function expandAliases(ids: Iterable<string>): string[] {
  const seen = new Set<string>();
  const expanded: string[] = [];
  const add = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    expanded.push(id);
  };
  for (const id of ids) {
    add(id);
    for (const alias of OPENCODE_GO_CANONICAL_ID_ALIASES[id] ?? []) {
      add(alias);
    }
  }
  return expanded;
}

/** 公式リストから canonical id を取得する。失敗時は null。 */
async function fetchOfficialCanonicalIds(): Promise<string[] | null> {
  try {
    const res = await fetch(OPENCODE_GO_MODELS_URL, {
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 600 },
    });

    if (!res.ok) {
      console.error(
        `[opencode-go] Official model list failed: ${res.status} ${res.statusText}`,
      );
      return null;
    }

    const json = (await res.json()) as GoModelsResponse;
    const data = Array.isArray(json.data) ? json.data : [];

    // `type: "chat"` かつ文字列の `canonical_id` を持つエントリのみを対象にする。
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const entry of data) {
      if (entry == null || typeof entry !== "object") continue;
      const { type, canonical_id } = entry as {
        type?: unknown;
        canonical_id?: unknown;
      };
      if (type !== "chat" || typeof canonical_id !== "string") continue;
      const canonicalId = canonical_id.trim();
      if (canonicalId === "" || seen.has(canonicalId)) continue;
      seen.add(canonicalId);
      ids.push(canonicalId);
    }

    if (ids.length === 0) {
      console.error("[opencode-go] Official model list had no chat canonical ids");
      return null;
    }

    return ids;
  } catch (err) {
    console.error(
      `[opencode-go] Error fetching official model list: ${String(err)}`,
    );
    return null;
  }
}

// models.dev のレスポンスは Next.js のデータキャッシュ上限 (2MB) を超えるため、
// `next.revalidate` は使わず、モジュールレベルで canonical id を10分キャッシュする。
// (app/lib/openrouter.ts の throughput キャッシュと同じ方式。)
let cachedModelsDevIds: string[] | null = null;
let cachedModelsDevAt = 0;
const CACHE_TTL_MS = 600_000; // 10分

/** models.dev の `opencode-go` プロバイダから canonical id を取得する。失敗時は null。 */
async function fetchModelsDevCanonicalIds(): Promise<string[] | null> {
  const now = Date.now();
  if (cachedModelsDevIds && now - cachedModelsDevAt < CACHE_TTL_MS) {
    return cachedModelsDevIds;
  }

  try {
    const res = await fetch(MODELS_DEV_URL, {
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      console.error(
        `[opencode-go] models.dev fetch failed: ${res.status} ${res.statusText}`,
      );
      return null;
    }

    const json = (await res.json()) as Record<string, ModelsDevProvider | undefined>;
    const models = json["opencode-go"]?.models;

    const ids: string[] = [];
    const seen = new Set<string>();
    for (const model of Object.values(models ?? {})) {
      // models.dev keeps retired plan models around with `status: "deprecated"`.
      if (model.status === "deprecated") continue;
      const canonicalId = model.canonical_model_id;
      if (typeof canonicalId !== "string") continue;
      const trimmed = canonicalId.trim();
      if (trimmed === "" || seen.has(trimmed)) continue;
      seen.add(trimmed);
      ids.push(trimmed);
    }

    if (ids.length === 0) {
      console.error("[opencode-go] models.dev had no OpenCode Go canonical ids");
      return null;
    }

    cachedModelsDevIds = ids;
    cachedModelsDevAt = now;
    return ids;
  } catch (err) {
    console.error(
      `[opencode-go] Error fetching models.dev catalog: ${String(err)}`,
    );
    return null;
  }
}

/**
 * OpenCode Go プランが提供する canonical id を返す。
 *
 * 公式リスト → models.dev → チェックイン済みスナップショットの順に試し、
 * 取得・パースのいずれかに失敗しても例外は投げない（`next build` やページ
 * 描画を止めない）。スナップショットが非空である限り空集合は返さない。
 */
export async function fetchOpenCodeGoCatalog(): Promise<OpenCodeGoCatalog> {
  const officialIds = await fetchOfficialCanonicalIds();
  if (officialIds) {
    return { canonicalIds: expandAliases(officialIds), source: "opencode" };
  }

  console.error("[opencode-go] Falling back to models.dev for plan catalog");
  const modelsDevIds = await fetchModelsDevCanonicalIds();
  if (modelsDevIds) {
    return { canonicalIds: expandAliases(modelsDevIds), source: "models.dev" };
  }

  console.error("[opencode-go] Falling back to checked-in snapshot for plan catalog");
  return {
    canonicalIds: expandAliases(OPENCODE_GO_CANONICAL_IDS),
    source: "snapshot",
  };
}
