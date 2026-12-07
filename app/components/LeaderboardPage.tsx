import Link from "next/link";
import ChartSection from "./ChartSection";
import type { LLMModel, LLMModelDefinition } from "../data/llm-definitions";
import { fetchOpenCodeGoCatalog } from "../lib/opencode-go";
import { OMNISCIENCE_V11_NET_SCORES } from "../data/omniscience-v11";

interface LeaderboardPageProps {
  models: readonly LLMModelDefinition[];
  activeView: "agent-code" | "agent-chat";
  title: string;
  description: string;
  sourceLabel: string;
  sourceUrl: string;
  snapshotDate: string;
}


export default async function LeaderboardPage({
  models: definitions,
  activeView,
  title,
  description,
  sourceLabel,
  sourceUrl,
  snapshotDate,
}: LeaderboardPageProps) {
  const openCodeGoCatalog = await fetchOpenCodeGoCatalog();

  return (
    <div className="flex min-h-screen flex-col bg-[#0a0a0a]">
      <header className="border-b border-white/5 px-6 py-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-gray-100">{title}</h1>
            <p className="text-sm text-gray-500">
              {description}
              <span className="ml-1 text-gray-600">
                (cost / time per task from the Arena Agent leaderboard)
              </span>
            </p>
          </div>
          <nav aria-label="Leaderboard view" className="flex flex-wrap rounded-lg border border-white/10 bg-[#0e0e0e] p-1 text-sm">
            <Link
              href="/agent/code"
              aria-current={activeView === "agent-code" ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 transition-colors ${activeView === "agent-code" ? "bg-blue-500/20 text-blue-300" : "text-gray-500 hover:text-gray-200"}`}
            >
              Agent Code
            </Link>
            <Link
              href="/agent/chat"
              aria-current={activeView === "agent-chat" ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 transition-colors ${activeView === "agent-chat" ? "bg-blue-500/20 text-blue-300" : "text-gray-500 hover:text-gray-200"}`}
            >
              Agent Chat
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex w-full flex-1 flex-col px-4 py-2">
        <ChartSection
          models={definitions.map((model) => ({
            ...model,
            omniscienceScore: OMNISCIENCE_V11_NET_SCORES[model.name],
          })) as LLMModel[]}
          openCodeGoCanonicalIds={openCodeGoCatalog.canonicalIds}
        />
      </main>

      <footer className="border-t border-white/5 px-6 py-3">
        <div className="mx-auto max-w-6xl">
          <p className="text-xs text-gray-600">
            Arena scores: {" "}
            <a className="underline hover:text-gray-400" href={sourceUrl} target="_blank" rel="noreferrer">
              {sourceLabel}
            </a>{" "}
            snapshot from {snapshotDate}.{" "}
            Cost per task is cost_per_task_p50 (Hugging Face, config: agent); Time per task (P50, min) is the Arena Agent leaderboard&apos;s Time per task column.
          </p>
        </div>
      </footer>
    </div>
  );
}
