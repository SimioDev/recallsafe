import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEntry, search, type MemoryEntry } from "../../src/memory/store.js";
import { cosineSimilarity, embed } from "../../src/memory/embeddings.js";

describe("appendEntry", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-store-"));
    file = join(dir, "memory.jsonl");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates the memory file owner-only (0600)", () => {
    appendEntry(file, { timestamp: "t", cwd: "/p", text: "x", embedding: null });
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("appends entries as one JSON object per line", () => {
    const entryA: MemoryEntry = {
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd: "/project",
      text: "first",
      embedding: null,
    };
    const entryB: MemoryEntry = {
      timestamp: "2026-01-01T00:01:00.000Z",
      cwd: "/project",
      text: "second",
      embedding: [0.1, 0.2],
    };

    appendEntry(file, entryA);
    appendEntry(file, entryB);

    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0])).toEqual(entryA);
    expect(JSON.parse(lines[1])).toEqual(entryB);
  });
});

describe("search", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-store-"));
    file = join(dir, "memory.jsonl");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    "ranks entries by semantic similarity and filters by cwd (real embeddings)",
    async () => {
      const text1 = "fixed a kubectl rollout bug";
      const text2 = "kubectl rollout restart deployment command";
      const text3 = "recipe for chocolate cake";
      const queryText = "kubectl patch rollout issue";

      const [embedding1, embedding2, embedding3, queryEmbedding] = await Promise.all([
        embed(text1),
        embed(text2),
        embed(text3),
        embed(queryText),
      ]);

      expect(embedding1).not.toBeNull();
      expect(embedding2).not.toBeNull();
      expect(embedding3).not.toBeNull();
      expect(queryEmbedding).not.toBeNull();

      appendEntry(file, {
        timestamp: "2026-01-01T00:00:00.000Z",
        cwd: "/project-a",
        text: text1,
        embedding: embedding1,
      });
      appendEntry(file, {
        timestamp: "2026-01-01T00:01:00.000Z",
        cwd: "/project-a",
        text: text2,
        embedding: embedding2,
      });
      appendEntry(file, {
        timestamp: "2026-01-01T00:02:00.000Z",
        cwd: "/project-b",
        text: text3,
        embedding: embedding3,
      });

      const results = search(file, queryEmbedding, { cwd: "/project-a", topK: 5 });

      expect(results).toHaveLength(2);
      expect(results.every((r) => r.cwd === "/project-a")).toBe(true);

      const score1 = cosineSimilarity(queryEmbedding as number[], embedding1 as number[]);
      const score2 = cosineSimilarity(queryEmbedding as number[], embedding2 as number[]);
      const expectedFirst = score1 >= score2 ? text1 : text2;

      expect(results[0].text).toBe(expectedFirst);
    },
    60_000,
  );

  it("falls back to most-recent-first order without throwing when queryEmbedding is null", () => {
    appendEntry(file, {
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd: "/project",
      text: "first",
      embedding: null,
    });
    appendEntry(file, {
      timestamp: "2026-01-01T00:01:00.000Z",
      cwd: "/project",
      text: "second",
      embedding: null,
    });
    appendEntry(file, {
      timestamp: "2026-01-01T00:02:00.000Z",
      cwd: "/project",
      text: "third",
      embedding: null,
    });

    const results = search(file, null, { topK: 10 });

    expect(results.map((r) => r.text)).toEqual(["third", "second", "first"]);
  });

  it("returns an empty array when cwd is given but nothing matches (no cross-cwd fallback, I5)", () => {
    appendEntry(file, {
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd: "/project-a",
      text: "only entry",
      embedding: null,
    });

    const results = search(file, null, { cwd: "/project-does-not-exist", topK: 10 });

    // A brand-new project's first session must never get memory injected
    // from a completely unrelated past project's cwd.
    expect(results).toEqual([]);
  });

  it("returns an empty array when the file does not exist yet", () => {
    const results = search(file, null, { topK: 10 });
    expect(results).toEqual([]);
  });

  it("skips one corrupted line and still returns the valid entries around it (I3)", () => {
    appendEntry(file, {
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd: "/project",
      text: "first valid entry",
      embedding: null,
    });
    appendFileSync(file, "this is not valid json {{{\n", "utf8");
    appendEntry(file, {
      timestamp: "2026-01-01T00:01:00.000Z",
      cwd: "/project",
      text: "second valid entry",
      embedding: null,
    });

    const results = search(file, null, { cwd: "/project", topK: 10 });

    expect(results.map((r) => r.text).sort()).toEqual(
      ["first valid entry", "second valid entry"].sort(),
    );
  });
});
