"use client";

import { useSyncExternalStore } from "react";
import { PROVIDER_COLORS, type Provider } from "../data/llm-definitions";

const CHANGE_EVENT = "chart-url-change";
export const OMNISCIENCE_SLIDER_MIN = -15;
export const OMNISCIENCE_SLIDER_MAX = 65;

function subscribe(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

export function useChartSearchParams() {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  return new URLSearchParams(search);
}

export function readChartFilters(params: URLSearchParams) {
  const selectedProviders = new Set(
    params.getAll("provider").filter(
      (value): value is Provider => Object.hasOwn(PROVIDER_COLORS, value),
    ),
  );
  const rawScore = params.get("omniscience");
  const score = rawScore === null || rawScore.trim() === "" ? NaN : Number(rawScore);
  const minOmniscience =
    Number.isInteger(score) && score >= OMNISCIENCE_SLIDER_MIN && score <= OMNISCIENCE_SLIDER_MAX
      ? score
      : null;
  return {
    selectedProviders,
    openCodeGoOnly: params.get("plan") === "opencode-go",
    minOmniscience,
    mode: params.get("mode") === "time" ? "time" as const : "cost" as const,
  };
}

export function updateChartUrl(
  key: string,
  values: string[],
  replace = false,
) {
  const url = new URL(window.location.href);
  url.searchParams.delete(key);
  values.forEach((value) => url.searchParams.append(key, value));
  if (url.href === window.location.href) return;
  window.history[replace ? "replaceState" : "pushState"](null, "", url);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
