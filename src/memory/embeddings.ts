import { join } from "node:path";
import { getRecallSafeDir } from "../config/paths.js";

const MODEL_ID = "Xenova/all-MiniLM-L6-v2";

/** Upper bound on the whole embed() call (model load + inference). Never hangs past this. */
export const EMBED_TIMEOUT_MS = 60_000;

export interface FeatureExtractionOutput {
  data: ArrayLike<number>;
}

export type FeatureExtractionPipeline = (
  text: string,
  options?: Record<string, unknown>,
) => Promise<FeatureExtractionOutput>;

export type PipelineLoader = () => Promise<FeatureExtractionPipeline>;

/**
 * Everything RecallSafe writes must live under ~/.recallsafe/ — never the
 * library's own default cache location inside node_modules, which can be
 * purged on a clean install or be unwritable under a root-owned global npm
 * install (silently making embed() return null forever, with no warning).
 */
export function modelCacheDir(): string {
  return join(getRecallSafeDir(), "models");
}

export async function defaultLoader(): Promise<FeatureExtractionPipeline> {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir = modelCacheDir();
  return (await pipeline(
    "feature-extraction",
    MODEL_ID,
  )) as unknown as FeatureExtractionPipeline;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export async function embed(
  text: string,
  loadPipeline: PipelineLoader = defaultLoader,
): Promise<number[] | null> {
  const run = async (): Promise<number[] | null> => {
    const extractor = await loadPipeline();
    const output = await extractor(text, { pooling: "mean", normalize: true });
    return Array.from(output.data);
  };

  try {
    return await withTimeout(run(), EMBED_TIMEOUT_MS);
  } catch {
    return null;
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
