import { embed } from "../memory/embeddings.js";
import { search } from "../memory/store.js";

const TOP_K = 5;

export async function handleSessionStart(cwd: string, memoryPath: string): Promise<string> {
  try {
    const queryEmbedding = await embed(`Working directory: ${cwd}`);
    const entries = search(memoryPath, queryEmbedding, { cwd, topK: TOP_K });
    if (entries.length === 0) {
      return "";
    }

    const lines = entries.map((entry) => `- [${entry.timestamp}] ${entry.text}`);
    return ["Recallsafe memory:", ...lines].join("\n");
  } catch {
    return "";
  }
}
