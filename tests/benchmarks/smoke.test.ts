import { describe, expect, it } from "vitest";
import { runHookOverheadBenchmark } from "../../benchmarks/hook-overhead.ts";
import { runGuardrailCoverageBenchmark } from "../../benchmarks/guardrail-coverage.ts";

describe("runHookOverheadBenchmark", () => {
  it("returns medianMs and p95Ms as finite non-negative numbers", () => {
    const result = runHookOverheadBenchmark(5);

    expect(typeof result.medianMs).toBe("number");
    expect(typeof result.p95Ms).toBe("number");
    expect(Number.isFinite(result.medianMs)).toBe(true);
    expect(Number.isFinite(result.p95Ms)).toBe(true);
    expect(result.medianMs).toBeGreaterThanOrEqual(0);
    expect(result.p95Ms).toBeGreaterThanOrEqual(0);
  });
});

describe("runGuardrailCoverageBenchmark", () => {
  it("returns blockedCount/falsePositiveCount/total with sane types for a small fixed sample", () => {
    const destructiveSamples = ["kubectl delete pod foo", "rm -rf /"];
    const safeSamples = ["kubectl get pods", 'echo "please delete nothing"'];

    const result = runGuardrailCoverageBenchmark(destructiveSamples, safeSamples);

    expect(typeof result.blockedCount).toBe("number");
    expect(typeof result.falsePositiveCount).toBe("number");
    expect(typeof result.total).toBe("number");
    expect(result.total).toBe(destructiveSamples.length + safeSamples.length);
    expect(result.blockedCount).toBeGreaterThanOrEqual(0);
    expect(result.blockedCount).toBeLessThanOrEqual(destructiveSamples.length);
    expect(result.falsePositiveCount).toBeGreaterThanOrEqual(0);
    expect(result.falsePositiveCount).toBeLessThanOrEqual(safeSamples.length);
  });
});
