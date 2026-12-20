import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runInitCursor, runInitGemini } from "../../src/commands/init.js";
import { mergeCursorHook } from "../../src/config/cursorHooks.js";
import { handleCheck } from "../../src/hooks/check.js";

describe("handleCheck", () => {
  let fakeHome: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    fakeHome = mkdtempSync(join(tmpdir(), "recallsafe-check-"));
    originalHome = process.env.HOME;
    process.env.HOME = fakeHome;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    rmSync(fakeHome, { recursive: true, force: true });
  });

  it("plain: blocks with exit 2 and the rule message on stderr", () => {
    const result = handleCheck("plain", "terraform destroy\n");
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/terraform destroy blocked/);
  });

  it("plain: allows a harmless command and an empty input", () => {
    expect(handleCheck("plain", "git status").exitCode).toBe(0);
    expect(handleCheck("plain", "   ").exitCode).toBe(0);
  });

  it("claude: reads tool_input.command like the Claude Code hook", () => {
    const blocked = handleCheck("claude", JSON.stringify({ tool_input: { command: "terraform destroy" } }));
    expect(blocked.exitCode).toBe(2);
    expect(handleCheck("claude", JSON.stringify({ tool_input: { command: "ls" } })).exitCode).toBe(0);
  });

  it("cursor: denies with a JSON verdict the agent can read, exit 0", () => {
    const result = handleCheck("cursor", JSON.stringify({ command: "terraform destroy", cwd: "/tmp" }));
    expect(result.exitCode).toBe(0);
    const verdict = JSON.parse(result.stdout ?? "");
    expect(verdict.permission).toBe("deny");
    expect(verdict.continue).toBe(true);
    expect(verdict.agent_message).toMatch(/terraform destroy blocked/);
    expect(verdict.user_message).toBe(verdict.agent_message);
  });

  it("cursor: always answers with valid JSON, including on garbage input", () => {
    const allowed = JSON.parse(handleCheck("cursor", JSON.stringify({ command: "ls" })).stdout ?? "");
    expect(allowed).toEqual({ continue: true, permission: "allow" });
    const garbage = handleCheck("cursor", "not json");
    expect(JSON.parse(garbage.stdout ?? "").permission).toBe("allow");
  });
});

describe("cursor hook registration", () => {
  it("adds the hook once and keeps unrelated hooks and keys", () => {
    const existing = {
      version: 1,
      hooks: { afterFileEdit: [{ command: "./format.sh" }], beforeShellExecution: [{ command: "./other.sh" }] },
    };
    const once = mergeCursorHook(existing) as typeof existing;
    const twice = mergeCursorHook(once) as typeof existing;
    expect(twice.hooks.afterFileEdit).toEqual([{ command: "./format.sh" }]);
    expect(twice.hooks.beforeShellExecution).toEqual([
      { command: "./other.sh" },
      { command: "recallsafe check --format cursor" },
    ]);
  });

  it("creates a versioned config from nothing", () => {
    expect(mergeCursorHook({})).toEqual({
      version: 1,
      hooks: { beforeShellExecution: [{ command: "recallsafe check --format cursor" }] },
    });
  });

  it("runInitCursor writes ~/.cursor/hooks.json", () => {
    const home = mkdtempSync(join(tmpdir(), "recallsafe-cursor-"));
    const originalHome = process.env.HOME;
    process.env.HOME = home;
    try {
      const path = join(home, ".cursor", "hooks.json");
      runInitCursor(path, () => true);
      runInitCursor(path, () => true);
      const written = JSON.parse(readFileSync(path, "utf8"));
      expect(written.hooks.beforeShellExecution).toHaveLength(1);
    } finally {
      process.env.HOME = originalHome;
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("gemini guardrail hook", () => {
  it("blocks a destructive shell call with exit 2 and the reason on stderr", () => {
    const payload = JSON.stringify({
      hook_event_name: "BeforeTool",
      tool_name: "run_shell_command",
      tool_input: { command: "terraform destroy" },
    });
    const result = handleCheck("gemini", payload);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBeTruthy();
  });

  it("allows a harmless command and garbage input", () => {
    const ok = JSON.stringify({ tool_name: "run_shell_command", tool_input: { command: "ls" } });
    expect(handleCheck("gemini", ok).exitCode).toBe(0);
    expect(handleCheck("gemini", "not json").exitCode).toBe(0);
  });

  it("runInitGemini merges into ~/.gemini/settings.json once and keeps other keys", () => {
    const home = mkdtempSync(join(tmpdir(), "recallsafe-gemini-"));
    try {
      const path = join(home, ".gemini", "settings.json");
      mkdirSync(join(home, ".gemini"), { recursive: true });
      writeFileSync(path, JSON.stringify({ theme: "dark" }));
      runInitGemini(path, () => true);
      runInitGemini(path, () => true);
      const written = JSON.parse(readFileSync(path, "utf8"));
      expect(written.theme).toBe("dark");
      expect(written.hooks.BeforeTool).toEqual([
        {
          matcher: "run_shell_command",
          hooks: [{ type: "command", command: "recallsafe check --format gemini" }],
        },
      ]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
