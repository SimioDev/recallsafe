import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handlePreToolUseBash } from "../../src/hooks/preToolUseBash.js";

describe("handlePreToolUseBash", () => {
  let fakeHome: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    fakeHome = mkdtempSync(join(tmpdir(), "recallsafe-hook-"));
    originalHome = process.env.HOME;
    process.env.HOME = fakeHome;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    rmSync(fakeHome, { recursive: true, force: true });
  });

  it("blocks a destructive command with exitCode 2 and the rule message", () => {
    const payload = JSON.stringify({
      tool_input: { command: "kubectl apply -f deploy.yaml" },
    });
    const result = handlePreToolUseBash(payload);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/kubectl write command blocked/);
  });

  it("allows a safe command with exitCode 0", () => {
    const payload = JSON.stringify({
      tool_input: { command: "kubectl get pods" },
    });
    expect(handlePreToolUseBash(payload)).toEqual({ exitCode: 0 });
  });

  it("never blocks on malformed JSON input", () => {
    expect(handlePreToolUseBash("{not json")).toEqual({ exitCode: 0 });
  });

  it("falls back to DEFAULT_RULES and still blocks when no rules.yaml exists yet", () => {
    const payload = JSON.stringify({
      tool_input: { command: "kubectl apply -f deploy.yaml" },
    });
    const result = handlePreToolUseBash(payload);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/kubectl write command blocked/);
  });

  it("blocks a command matched only by a custom rule loaded from the real rules.yaml", () => {
    const dir = join(fakeHome, ".recallsafe");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "rules.yaml"),
      '- pattern: "\\\\bnpm\\\\s+publish\\\\b"\n  message: "npm publish blocked by custom project rule"\n',
    );

    const payload = JSON.stringify({
      tool_input: { command: "npm publish" },
    });
    const result = handlePreToolUseBash(payload);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/npm publish blocked by custom project rule/);
  });

  it("does not silently block every command when rules.yaml has an entry missing pattern/message", () => {
    const dir = join(fakeHome, ".recallsafe");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "rules.yaml"), '- note: "oops, forgot pattern and message"\n');

    const safePayload = JSON.stringify({
      tool_input: { command: "echo hello" },
    });
    const safeResult = handlePreToolUseBash(safePayload);
    expect(safeResult).toEqual({ exitCode: 0 });

    const destructivePayload = JSON.stringify({
      tool_input: { command: "kubectl apply -f deploy.yaml" },
    });
    const destructiveResult = handlePreToolUseBash(destructivePayload);
    expect(destructiveResult.exitCode).toBe(2);
    expect(destructiveResult.stderr).toMatch(/kubectl write command blocked/);
  });

  it("falls back to DEFAULT_RULES and still blocks known-destructive commands when rules.yaml has one rule with an invalid regex pattern (C2)", () => {
    const dir = join(fakeHome, ".recallsafe");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "rules.yaml"),
      [
        "- pattern: \"\\\\bnpm\\\\s+publish\\\\b\"",
        "  message: \"npm publish blocked\"",
        "- pattern: \"(?<=foo\"",
        "  message: \"invalid regex, does not compile\"",
        "",
      ].join("\n"),
    );

    const destructivePayload = JSON.stringify({
      tool_input: { command: "rm -rf /" },
    });
    const destructiveResult = handlePreToolUseBash(destructivePayload);
    expect(destructiveResult.exitCode).toBe(2);

    const safePayload = JSON.stringify({ tool_input: { command: "ls -la" } });
    expect(handlePreToolUseBash(safePayload)).toEqual({ exitCode: 0 });
  });

  it("does not silently block every command when rules.yaml parses to a non-array value", () => {
    const dir = join(fakeHome, ".recallsafe");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "rules.yaml"), "just a plain scalar, not a rule list\n");

    const safePayload = JSON.stringify({
      tool_input: { command: "echo hello" },
    });
    expect(handlePreToolUseBash(safePayload)).toEqual({ exitCode: 0 });

    const destructivePayload = JSON.stringify({
      tool_input: { command: "kubectl apply -f deploy.yaml" },
    });
    const destructiveResult = handlePreToolUseBash(destructivePayload);
    expect(destructiveResult.exitCode).toBe(2);
    expect(destructiveResult.stderr).toMatch(/kubectl write command blocked/);
  });
});
