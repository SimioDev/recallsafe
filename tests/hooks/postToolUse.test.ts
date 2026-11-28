import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordAction } from "../../src/hooks/postToolUse.js";

describe("recordAction", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-posttooluse-"));
    file = join(dir, "buffer.log");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates the buffer file owner-only (0600)", () => {
    recordAction(file, "Bash", "ls");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("appends 3 correctly-truncated lines across 3 calls", () => {
    const longDetail =
      "a".repeat(80); // longer than 60 chars, must be truncated to 57 chars + "..."

    recordAction(file, "Bash", "kubectl get pods");
    recordAction(file, "Edit", longDetail);
    recordAction(file, "Read", "src/index.ts");

    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(3);

    expect(lines[0]).toBe("Bash: kubectl get pods");
    expect(lines[2]).toBe("Read: src/index.ts");

    const expectedTruncated = `${"a".repeat(57)}...`;
    expect(lines[1]).toBe(`Edit: ${expectedTruncated}`);
    expect(expectedTruncated).toHaveLength(60);
  });

  it("strips newlines from the detail before truncating", () => {
    recordAction(file, "Bash", "line one\nline two");

    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe("Bash: line one line two");
  });

  it("omits the colon separator when detail is empty", () => {
    recordAction(file, "TaskStop", "");

    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines[0]).toBe("TaskStop");
  });
});
