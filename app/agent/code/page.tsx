import type { Metadata } from "next";
import LeaderboardPage from "../../components/LeaderboardPage";
import { AGENT_CODE_MODELS, AGENT_CODE_SNAPSHOT_DATE } from "../../data/agent-code-models";

export const metadata: Metadata = {
  title: "LLM Agent Code Performance Stats",
  description: "Agent Coding Index performance comparison - Arena score vs cost / time per task (toggle)",
};

export default function AgentCodePage() {
  return (
    <LeaderboardPage
      models={AGENT_CODE_MODELS}
      activeView="agent-code"
      title="LLM Agent Code Performance Stats"
      description="Agent Coding Index performance comparison - Arena score vs cost / time per task"
      sourceLabel="Arena Agent Coding Index via Hugging Face (CC-BY-4.0)"
      sourceUrl="https://arena.ai/leaderboard/agent/code"
      snapshotDate={AGENT_CODE_SNAPSHOT_DATE}
    />
  );
}
