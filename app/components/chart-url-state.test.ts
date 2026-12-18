import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readChartFilters } from "./chart-url-state";

test("reads shareable chart filters", () => {
  const filters = readChartFilters(new URLSearchParams(
    "provider=openai&provider=anthropic&plan=opencode-go&omniscience=-15&mode=time",
  ));
  assert.deepEqual([...filters.selectedProviders], ["openai", "anthropic"]);
  assert.equal(filters.openCodeGoOnly, true);
  assert.equal(filters.minOmniscience, -15);
  assert.equal(filters.mode, "time");
});

test("ignores invalid filter values", () => {
  const filters = readChartFilters(new URLSearchParams(
    "provider=unknown&provider=toString&plan=other&omniscience=66&mode=other",
  ));
  assert.equal(filters.selectedProviders.size, 0);
  assert.equal(filters.openCodeGoOnly, false);
  assert.equal(filters.minOmniscience, null);
  assert.equal(filters.mode, "cost");
  for (const value of ["", "NaN", "1.5", "-16", "Infinity"]) {
    assert.equal(readChartFilters(new URLSearchParams({ omniscience: value })).minOmniscience, null);
  }
});
