import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { handlePreToolUseBash } from "../dist/hooks/preToolUseBash.js";

export interface HookOverheadResult {
  medianMs: number;
  p95Ms: number;
}

const SAFE_COMMAND_PAYLOAD = JSON.stringify({
  tool_input: { command: "ls -la" },
});

function percentile(sortedSamplesMs: number[], p: number): number {
  if (sortedSamplesMs.length === 0) {
    return 0;
  }
  const index = Math.min(
    sortedSamplesMs.length - 1,
    Math.floor(p * sortedSamplesMs.length),
  );
  return sortedSamplesMs[index];
}

export function runHookOverheadBenchmark(iterations: number): HookOverheadResult {
  const samplesMs: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    handlePreToolUseBash(SAFE_COMMAND_PAYLOAD);
    samplesMs.push(performance.now() - start);
  }
  samplesMs.sort((a, b) => a - b);
  return {
    medianMs: percentile(samplesMs, 0.5),
    p95Ms: percentile(samplesMs, 0.95),
  };
}

const thisFilePath = fileURLToPath(import.meta.url);
const isMainEntry =
  process.argv[1] !== undefined &&
  pathToFileURL(process.argv[1]).href === import.meta.url;

if (isMainEntry) {
  const iterations = 1000;
  const result = runHookOverheadBenchmark(iterations);

  const reportPath = join(dirname(thisFilePath), "report.json");
  const existingReport = existsSync(reportPath)
    ? (JSON.parse(readFileSync(reportPath, "utf8")) as Record<string, unknown>)
    : {};
  const report = {
    ...existingReport,
    generatedAt: new Date().toISOString(),
    hookOverhead: { iterations, ...result },
  };
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  console.log(`hook overhead: median=${result.medianMs.toFixed(3)}ms p95=${result.p95Ms.toFixed(3)}ms (${iterations} iterations)`);
}
