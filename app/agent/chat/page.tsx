import type { Metadata } from "next";
import LeaderboardPage from "../../components/LeaderboardPage";
import { AGENT_CHAT_MODELS, AGENT_CHAT_SNAPSHOT_DATE } from "../../data/agent-chat-models";

export const metadata: Metadata = {
  title: "LLM Agent Chat Performance Stats",
  description: "Agent Chat Index performance comparison - Arena score vs cost per task (Hugging Face lmarena-ai/leaderboard-dataset, config agent, cost_per_task_p50)",
};

export default function AgentChatPage() {
  return (
    <LeaderboardPage
      models={AGENT_CHAT_MODELS}
      activeView="agent-chat"
      title="LLM Agent Chat Performance Stats"
      description="Agent Chat Index performance comparison - Arena score vs cost per task"
      sourceLabel="Arena Agent Chat Index via Hugging Face (CC-BY-4.0)"
      sourceUrl="https://arena.ai/leaderboard/agent/chat"
      snapshotDate={AGENT_CHAT_SNAPSHOT_DATE}
    />
  );
}
