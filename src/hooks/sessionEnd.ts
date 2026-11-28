import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { embed } from "../memory/embeddings.js";
import { appendEntry, type MemoryEntry } from "../memory/store.js";

export async function finalizeSession(
  bufferPath: string,
  memoryPath: string,
  cwd: string,
): Promise<void> {
  if (!existsSync(bufferPath)) {
    return;
  }

  const lines = readFileSync(bufferPath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) {
    unlinkSync(bufferPath);
    return;
  }

  const text = lines.join("\n");
  const embedding = await embed(text);

  const entry: MemoryEntry = {
    timestamp: new Date().toISOString(),
    cwd,
    text,
    embedding,
  };

  appendEntry(memoryPath, entry);
  unlinkSync(bufferPath);
}
