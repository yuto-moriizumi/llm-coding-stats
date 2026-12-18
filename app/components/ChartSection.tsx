"use client";

import { useState, useCallback } from "react";
import ParetoChart from "./ParetoChart";
import type { LLMModel } from "../data/llm-definitions";
import { readChartFilters, updateChartUrl, useChartSearchParams } from "./chart-url-state";

interface ChartSectionProps {
  models: LLMModel[];
  openCodeGoCanonicalIds: readonly string[];
}

export default function ChartSection({
  models,
  openCodeGoCanonicalIds,
}: ChartSectionProps) {
  const [selectedModel, setSelectedModel] = useState<LLMModel | null>(null);
  const { mode: activeMode } = readChartFilters(useChartSearchParams());
  const handleSelectModel = useCallback((model: LLMModel) => {
    setSelectedModel((prev) =>
      prev?.name === model.name ? null : model,
    );
  }, []);

  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      {/* Pareto frontier: Arena Score vs cost / time per task */}
      <div className="relative flex flex-1 flex-col rounded-lg border border-white/5 bg-[#0e0e0e]">
        <div
          role="group"
          aria-label="X-axis metric"
          className="absolute right-3 top-3 z-20 flex items-center gap-0.5 rounded-md border border-white/10 bg-gray-900/80 p-0.5 backdrop-blur-sm"
        >
          {(
            [
              { value: "cost", label: "Cost" },
              { value: "time", label: "Time" },
            ] as const
          ).map((option) => {
            const active = activeMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => updateChartUrl("mode", option.value === "cost" ? [] : [option.value])}
                aria-pressed={active}
                aria-label={`X-axis metric: ${option.label}`}
                className={`rounded px-2 py-0.5 text-xs transition-colors ${
                  active
                    ? "border border-blue-500/60 bg-blue-500/20 text-blue-400"
                    : "border border-transparent text-gray-500 hover:text-gray-300"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <ParetoChart
          models={models}
          selectedModel={selectedModel}
          onSelectModel={handleSelectModel}
          openCodeGoCanonicalIds={openCodeGoCanonicalIds}
          mode={activeMode}
        />
      </div>
    </div>
  );
}
