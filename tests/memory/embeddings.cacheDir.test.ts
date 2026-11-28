import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Stubs @huggingface/transformers entirely so this test never touches the
// network or loads a real model — it only verifies that defaultLoader sets
// env.cacheDir to somewhere under ~/.recallsafe/ BEFORE calling pipeline().
const envStub: { cacheDir: string | null } = { cacheDir: null };
const pipelineMock = vi.fn(async () => async () => ({ data: [0, 0, 0] }));

vi.mock("@huggingface/transformers", () => ({
  pipeline: pipelineMock,
  env: envStub,
}));

describe("embeddings model cache dir (I7)", () => {
  let originalHome: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    process.env.HOME = "/fake/home";
    envStub.cacheDir = null;
    pipelineMock.mockClear();
  });

  afterEach(() => {
    process.env.HOME = originalHome;
  });

  it("sets env.cacheDir to ~/.recallsafe/models before loading the pipeline", async () => {
    const { defaultLoader, modelCacheDir } = await import(
      "../../src/memory/embeddings.js"
    );

    expect(modelCacheDir()).toBe(join("/fake/home", ".recallsafe", "models"));

    await defaultLoader();

    expect(envStub.cacheDir).toBe(join("/fake/home", ".recallsafe", "models"));
    expect(pipelineMock).toHaveBeenCalled();
  });
});
