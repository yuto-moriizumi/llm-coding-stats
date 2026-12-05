"use client";

import { useState, useCallback } from "react";
import ParetoChart, { type ChartMode } from "./ParetoChart";
import ThroughputPriceChart from "./ThroughputPriceChart";
import type { LLMModel } from "../data/llm-definitions";
import { type EndpointData } from "../lib/openrouter";

interface ChartSectionProps {
  models: LLMModel[];
  /** Provider endpoints — only available for the token-priced (/ and /chat) views. */
  endpointMap?: Map<string, EndpointData[]>;
  openCodeGoCanonicalIds: readonly string[];
  /** x-axis metric. "cost" is the agent views' raw Cost per task. */
  mode?: ChartMode;
}

export default function ChartSection({
  models,
  endpointMap,
  openCodeGoCanonicalIds,
  mode = "price",
}: ChartSectionProps) {
  const [selectedModel, setSelectedModel] = useState<LLMModel | null>(null);
  const [priceRatio, setPriceRatio] = useState<number>(3);
  const [activeMode, setActiveMode] = useState<ChartMode>(mode);
  // Agent views can toggle the pareto x-axis between cost and time. Price views
  // (/ and /chat) never render the toggle and stay exactly as before.
  const isAgentView = mode === "cost" || mode === "time";
  const handleSelectModel = useCallback((model: LLMModel) => {
    setSelectedModel((prev) =>
      prev?.name === model.name ? null : model,
    );
  }, []);

  const selectedEndpoints =
    mode === "price" && selectedModel
      ? (endpointMap?.get(selectedModel.name) ?? null)
      : null;

  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      {/* Price ratio slider - only affects the blended token price (price mode) */}
      {mode === "price" && (
        <div className="flex items-center gap-3 rounded-lg border border-white/5 bg-[#0e0e0e] px-4 py-3">
          <span className="text-sm font-medium text-gray-400">
            Blended Price Ratio (Input:Output):
          </span>
          <input
            type="range"
            min={3}
            max={10}
            step={1}
            value={priceRatio}
            onChange={(e) => setPriceRatio(Number(e.target.value))}
            className="throughput-slider h-1.5 w-48 cursor-pointer accent-blue-500 sm:w-64 lg:w-80"
            title={`Price ratio: ${priceRatio}:1`}
          />
          <span className="min-w-[3rem] text-sm font-semibold text-blue-400">{priceRatio}:1</span>
        </div>
      )}

      {/* Upper chart: Pareto frontier (Arena Score vs price / cost / time per task) */}
      <div
        className={`flex flex-1 flex-col rounded-lg border border-white/5 bg-[#0e0e0e]${isAgentView ? " relative" : ""}`}
      >
        {isAgentView && (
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
                  onClick={() => setActiveMode(option.value)}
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
        )}
        <ParetoChart
          models={models}
          selectedModel={selectedModel}
          onSelectModel={handleSelectModel}
          priceRatio={priceRatio}
          openCodeGoCanonicalIds={openCodeGoCanonicalIds}
          mode={isAgentView ? activeMode : mode}
        />
      </div>

      {/* Lower chart: Provider-level throughput vs effective price (price mode only) */}
      {mode === "price" && selectedModel && (
        <div className="flex flex-1 flex-col rounded-lg border border-white/5 bg-[#0e0e0e]">
          <ThroughputPriceChart
            endpoints={selectedEndpoints}
            modelName={selectedModel.name}
            openrouterSlug={selectedModel.openrouterSlug}
            priceRatio={priceRatio}
          />
        </div>
      )}
    </div>
  );
}
