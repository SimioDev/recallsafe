import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finalizeSession } from "../../src/hooks/sessionEnd.js";
import type { MemoryEntry } from "../../src/memory/store.js";

describe("finalizeSession", () => {
  let dir: string;
  let bufferPath: string;
  let memoryPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-sessionend-"));
    bufferPath = join(dir, "buffer.log");
    memoryPath = join(dir, "memory.jsonl");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    "joins a 3-line buffer into one embedded memory entry and removes the buffer (real embeddings)",
    async () => {
      const cwd = "/work/payments-service";
      writeFileSync(
        bufferPath,
        ["Bash: kubectl get pods", "Edit: src/index.ts", "Read: README.md"].join("\n") + "\n",
        "utf8",
      );

      await finalizeSession(bufferPath, memoryPath, cwd);

      expect(existsSync(bufferPath)).toBe(false);

      const lines = readFileSync(memoryPath, "utf8").trim().split("\n");
      expect(lines).toHaveLength(1);

      const entry = JSON.parse(lines[0]) as MemoryEntry;
      expect(entry.cwd).toBe(cwd);
      expect(entry.text).toContain("Bash: kubectl get pods");
      expect(entry.text).toContain("Edit: src/index.ts");
      expect(entry.text).toContain("Read: README.md");
      expect(entry.embedding).not.toBeNull();
      expect(entry.embedding?.length).toBeGreaterThan(0);
    },
    60_000,
  );

  it("is a safe no-op when the buffer file does not exist", async () => {
    await expect(
      finalizeSession(join(dir, "missing.log"), memoryPath, "/work/payments-service"),
    ).resolves.toBeUndefined();

    expect(existsSync(memoryPath)).toBe(false);
  });
});
