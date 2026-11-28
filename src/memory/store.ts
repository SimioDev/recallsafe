import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { cosineSimilarity } from "./embeddings.js";

export interface MemoryEntry {
  timestamp: string;
  cwd: string;
  text: string;
  embedding: number[] | null;
}

export function appendEntry(path: string, entry: MemoryEntry): void {
  appendFileSync(path, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
}

function readEntries(path: string): MemoryEntry[] {
  if (!existsSync(path)) {
    return [];
  }

  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      try {
        return JSON.parse(line) as MemoryEntry;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is MemoryEntry => entry !== null);
}

export function search(
  path: string,
  queryEmbedding: number[] | null,
  opts: { cwd?: string; topK: number },
): MemoryEntry[] {
  const entries = readEntries(path);

  // Scoped strictly to the given cwd: a cwd with zero matches returns zero
  // entries, never broadened to other working directories (that would leak
  // history/paths from an unrelated project into a brand-new one).
  const scoped =
    opts.cwd !== undefined ? entries.filter((entry) => entry.cwd === opts.cwd) : entries;

  const ranked =
    queryEmbedding === null
      ? [...scoped].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
      : [...scoped].sort((a, b) => {
          const scoreA = a.embedding ? cosineSimilarity(queryEmbedding, a.embedding) : -Infinity;
          const scoreB = b.embedding ? cosineSimilarity(queryEmbedding, b.embedding) : -Infinity;
          return scoreB - scoreA;
        });

  return ranked.slice(0, opts.topK);
}
