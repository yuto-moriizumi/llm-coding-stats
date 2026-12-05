# LLM Coding Stats

LLM の性能、価格、スループットを比較する Next.js アプリです。`/` では Code Arena、`/chat` では Text Arena Overall のスコアと 1M tokens あたりの blended price を散布図で表示し、モデルを選択すると OpenRouter 上の provider endpoint ごとの価格と throughput も確認できます。`/agent/code` では Arena Agent Coding Index、`/agent/chat` では Arena Agent Chat Index のスコアと Cost per task を散布図で表示します。この 2 ページはパレート図右上の切替ボタンで Cost と Time を切り替えられ、OpenRouter を一切使いません。

## Data Sources

- `app/data/llm-models.ts`: モデル名、provider、OpenRouter slug、canonicalId、Arena Score、deprecated フラグを管理します。
- `app/data/chat-models.ts`: Text Arena Overall のモデルとスコアを、Code Arena データとは独立して管理します。
- `app/data/agent-code-models.ts`: Arena Agent Coding Index のモデルとスコア、Cost per task、Time per task を管理します。
- `app/data/agent-chat-models.ts`: Arena Agent Chat Index のモデルとスコア、Cost per task、Time per task を管理します。
- `app/data/llm-definitions.ts`: モデル型、provider の表示設定、blended price 計算を管理します。
- `app/data/opencode-go-models.ts`: OpenCode Go プランの canonical id スナップショット（フォールバック用）と、models.dev が別スナップショットとして扱う同一モデルのエイリアスを管理します。
- OpenRouter API: `/` と `/chat` の価格と throughput を実行時に取得します。価格が取得できない場合は `0` として扱います。
- `app/lib/openrouter.ts`: OpenRouter API fetch と10分キャッシュを管理します。
- `app/lib/opencode-go.ts`: ビルド/ISR 時に OpenCode Go の公式モデル一覧から canonical id を取得します。取得できない場合は models.dev の `opencode-go` プロバイダ、最後に `app/data/opencode-go-models.ts` のスナップショットへフォールバックします。
- models.dev: `canonical_model_id` をモデル同一性の参照キー（`canonicalId`）として使います。`openrouterSlug` とは独立した名前空間で、OpenCode Go のプラン提供判定などに使います。
- `scripts/backfill-canonical-ids.ts`: models.dev の `openrouter` プロバイダから `openrouterSlug` 経由で `canonicalId` を解決し、4 つのレジストリへ反映します（冪等）。
- `scripts/backfill-agent-cost.ts`: Hugging Face の `agent` 分割から `cost_per_task_p50` を取得し、agent 2 つのレジストリへ `costPerTask` として反映します（冪等）。
- `scripts/agent-time-p50.json` と `scripts/backfill-agent-time.ts`: 各ページの Arena Agent リーダーボード（[/agent/code](https://arena.ai/leaderboard/agent/code) / [/agent/chat](https://arena.ai/leaderboard/agent/chat)）の「Time per task (P50)」列を、ページ別に `code` / `chat` セクションへスナップショットとして保存し、それぞれ対応するレジストリへ `timePerTask`（分）として反映します（冪等・片方の値をもう片方へコピーしません）。値は Playwright で各ページの共有カード表（`data-share-measure="time"`）から取得します。リーダーボードの `N/A` は欠損、秒単位（例 `25 s`）は分に換算して保存します。

Arena Score は公開ベンチマークを元にした手動管理の値を含みます。`/` と `/chat` の価格と throughput は OpenRouter API の応答に依存するため、API 側の変更や一時的な失敗で欠損する場合があります。

Agent の 2 ページは arena.ai の leaderboard ではなく、公式の Hugging Face データセット [`lmarena-ai/leaderboard-dataset`](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset)（CC-BY-4.0）のスナップショットです。スコアは `agent_capability` / `latest` 分割を `category` で絞り込んだ値（`category=code` が `/agent/code`、`category=chat` が `/agent/chat`）で、Cost per task は同じデータセットの `agent` / `latest` 分割の `cost_per_task_p50`（USD per task, p50）をモデル名で突合した値です。Time per task (P50) はこのデータセットには含まれないため、各 [Arena Agent リーダーボード](https://arena.ai/leaderboard/agent/code)（[/agent/chat](https://arena.ai/leaderboard/agent/chat)）に表示される「Time per task (P50)」列を Playwright で取得し、`scripts/agent-time-p50.json` に **ページ別**（`code` / `chat`）のスナップショット（分）として保存して、それぞれのレジストリへモデル名で突合します。両ページの値は全く別（例: Gemini 4 Neon が code `22.6 min` / chat `6.1 min`）なので、片方の値をもう片方にコピーしてはいけません。秒単位の値は分に換算済みです。パレート図右上の切替ボタンで Cost / Time を切り替えます。欠損値（`N/A`）を持つモデルはそのチャートに表示されません。

## Development

依存関係をインストールします。

```bash
npm ci
```

開発サーバーを起動します。

```bash
npm run dev
```

ブラウザで `http://localhost:3000` を開きます。

## Commands

```bash
npm run dev            # Start the development server
npm run build          # Create a production build
npm run start          # Serve the production build
npm run lint           # Run ESLint
npm run typecheck      # Run TypeScript type checking
npm run extract-models # Extract model names and scores from an HTML file
npm run extract-models -- --write --target code # Update Code Arena data
npm run extract-models -- --write --target chat # Update Text Arena data
npx tsx scripts/backfill-canonical-ids.ts # Resolve canonicalId from models.dev
npx tsx scripts/backfill-agent-cost.ts    # Refresh Cost per task (USD, p50) for the agent registries
npx tsx scripts/backfill-agent-time.ts    # Refresh Time per task (P50, min) for the agent registries
```

`npm run extract-models` はデフォルトで `data.html` を読みます。別ファイルを使う場合はパスを渡します。
同じモデル名が複数行ある場合は、最も高いスコアの行だけを抽出します。価格が `N/A` のモデルは価格を `0` として出力します。
`--write` を指定すると、抽出したモデルの Arena Score とモデル一覧を対象ファイルに反映します。`--target code`（既定値）は `app/data/llm-models.ts`、`--target chat` は `app/data/chat-models.ts` を更新します。既存モデルの provider、OpenRouter slug、deprecated 設定は維持され、未知のモデルはメタデータを追加するまで安全にエラーになります。

```bash
npm run extract-models -- ./path/to/data.html
npm run extract-models -- ./path/to/text-arena.html --target chat
```

## Updating Model Data

1. `app/data/llm-models.ts` の `LLM_MODELS` にモデル、provider、Arena Score を追加または更新します。
2. 価格や throughput を取得するモデルは、`app/data/llm-models.ts` のモデル定義に `openrouterSlug` を追加します。
3. `openrouterSlug` を追加・変更したら `npx tsx scripts/backfill-canonical-ids.ts` を実行し、`canonicalId` を再解決します。
4. agent の Cost per task を更新したら `npx tsx scripts/backfill-agent-cost.ts` を実行し、`costPerTask` を反映します。Time per task (P50) を更新する場合は Playwright で [/agent/code](https://arena.ai/leaderboard/agent/code) と [/agent/chat](https://arena.ai/leaderboard/agent/chat) の共有カード表から値を取得して `scripts/agent-time-p50.json` の `code` / `chat` をそれぞれ更新し、`npx tsx scripts/backfill-agent-time.ts` を実行して `timePerTask` を反映します。
5. モデルの provider を追加する場合は、`app/data/llm-definitions.ts` の `Provider` 型、`PROVIDER_COLORS`、`PROVIDER_LABELS` も更新します。
6. 変更後に検証コマンドを実行します。

```bash
npm run typecheck
npm run lint
npm run build
```

## Notes

- このアプリは Next.js App Router と Recharts を使っています。
- `/` と `/chat` の OpenRouter の価格と throughput は 10分間キャッシュされます。
- `/` と `/chat` では、価格ゼロのモデルは価格軸の表示や Pareto 計算から除外される場合があります。
- `/agent/code` と `/agent/chat` は散布図のみで、OpenRouter の API・価格・throughput・provider endpoint チャートは使いません。Cost 表示では `costPerTask` を、Time 表示では `timePerTask` を持たないモデルはチャートに表示されません。「OpenCode Go」フィルターは `canonicalId` 判定なので、これらのページでも OpenRouter なしで動作します。
- 「OpenCode Go」フィルターを有効にすると、OpenCode Go プランで提供されるモデルだけに絞り込みます。判定は models.dev の canonical id（`canonicalId`）で行い、OpenRouter には依存しません。ビルド/ISR 時に `https://opencode.ai/inference/go/v1/models` の `canonical_id` を取得し、取得できない場合は models.dev の `opencode-go` プロバイダ、最後にスナップショット（2026-12-05 時点）へフォールバックします。`canonicalId` を持たないエントリは一致しません。models.dev が別スナップショットとして扱う同一モデルは `OPENCODE_GO_CANONICAL_ID_ALIASES` で明示的に対応付けています（現状は `alibaba/qwen3.8-max` → `alibaba/qwen3.8-max-0902` のみ）。
- `AGENTS.md` の指示通り、Next.js の挙動を確認する場合は `node_modules/next/dist/docs/` のローカルドキュメントを参照してください。
