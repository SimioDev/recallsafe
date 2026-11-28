import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleSessionStart } from "../../src/hooks/sessionStart.js";
import { appendEntry, type MemoryEntry } from "../../src/memory/store.js";
import { embed } from "../../src/memory/embeddings.js";

describe("handleSessionStart", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-session-"));
    file = join(dir, "memory.jsonl");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    "returns the text of a stored entry for the same cwd (real embeddings)",
    async () => {
      const cwd = "/work/payments-service";
      const text = "Fixed a kubectl rollout bug by pinning the image digest";
      const embedding = await embed(text);
      expect(embedding).not.toBeNull();

      const entry: MemoryEntry = {
        timestamp: "2026-11-20T10:00:00.000Z",
        cwd,
        text,
        embedding,
      };
      appendEntry(file, entry);

      const output = await handleSessionStart(cwd, file);

      expect(output).toContain(text);
    },
    60_000,
  );

  it(
    "returns an empty string when the memory file is empty (real embeddings)",
    async () => {
      writeFileSync(file, "", "utf8");

      const output = await handleSessionStart("/work/payments-service", file);

      expect(output).toBe("");
    },
    60_000,
  );

  it("returns an empty string when the memory file does not exist", async () => {
    const output = await handleSessionStart("/work/payments-service", join(dir, "missing.jsonl"));

    expect(output).toBe("");
  });
});
