import { describe, expect, it, vi } from "vitest";
import {
  cosineSimilarity,
  embed,
  EMBED_TIMEOUT_MS,
  type PipelineLoader,
} from "../../src/memory/embeddings.js";

describe("cosineSimilarity", () => {
  it("returns 1 for identical vectors", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 10);
  });

  it("returns 0 for orthogonal vectors", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 10);
  });

  it("returns -1 for opposite vectors", () => {
    expect(cosineSimilarity([1, 2, 3], [-1, -2, -3])).toBeCloseTo(-1, 10);
  });

  it("computes a known non-trivial value", () => {
    expect(cosineSimilarity([1, 2, 3], [4, 5, 6])).toBeCloseTo(
      0.9746318461970762,
      10,
    );
  });
});

describe("embed", () => {
  it("resolves to null when the pipeline loader rejects (model unavailable)", async () => {
    const failingLoader: PipelineLoader = () =>
      Promise.reject(new Error("no network / invalid cache dir"));

    await expect(embed("hello world", failingLoader)).resolves.toBeNull();
  });

  it("resolves to null when the pipeline loader throws synchronously", async () => {
    const throwingLoader: PipelineLoader = () => {
      throw new Error("boom");
    };

    await expect(embed("hello world", throwingLoader)).resolves.toBeNull();
  });

  it("resolves to null, not a hang, when the pipeline loader never resolves", async () => {
    vi.useFakeTimers();
    try {
      const hangingLoader: PipelineLoader = () => new Promise(() => {});

      const result = embed("hello world", hangingLoader);
      await vi.advanceTimersByTimeAsync(EMBED_TIMEOUT_MS + 1_000);

      await expect(result).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it(
    "yields higher similarity for semantically related sentences than for an unrelated one (real local model)",
    async () => {
      const a = await embed("kubectl patch rollout issue");
      const b = await embed("fixed a kubectl rollout bug");
      const c = await embed("recipe for chocolate cake");

      expect(a).not.toBeNull();
      expect(b).not.toBeNull();
      expect(c).not.toBeNull();

      const related = cosineSimilarity(a as number[], b as number[]);
      const unrelated = cosineSimilarity(a as number[], c as number[]);

      expect(related).toBeGreaterThan(unrelated);
    },
    60_000,
  );
});
