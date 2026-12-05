# LLM Agent Stats

Arena Agent Coding Index / Agent Chat Index のスコアと Cost per task、Time per task を比較する Next.js アプリです。`/agent/code` と `/agent/chat` でパレート図を表示し、右上の切替ボタンで Cost と Time を切り替えます。`/` は `/agent/code` にリダイレクトします。

## Data sources

- `app/data/agent-code-models.ts` と `app/data/agent-chat-models.ts`: Hugging Face の `lmarena-ai/leaderboard-dataset`（CC-BY-4.0）から取得した Agent Code / Agent Chat のスナップショットです。
- `costPerTask` は同データセットの `agent` / `latest` 分割にある `cost_per_task_p50`（USD/task）です。
- `timePerTask` は各 Arena Agent リーダーボードの Time per task (P50)（分）です。スナップショットは `scripts/agent-time-p50.json` に保存されます。
- `canonicalId` は models.dev の `canonical_model_id` です。OpenCode Go のフィルターは canonical ID で判定し、価格 API は使用しません。

## Development

```bash
npm ci
npm run dev
```

## Commands

```bash
npm run build
npm run lint
npm run typecheck
npx tsx scripts/backfill-canonical-ids.ts
npx tsx scripts/backfill-agent-cost.ts
npx tsx scripts/backfill-agent-time.ts
```

Agent データを更新する場合は、CC-BY-4.0 の帰属表示を維持してください。Code と Chat の Agent ボードは別データです。スコア、コスト、時間を相互にコピーしないでください。
