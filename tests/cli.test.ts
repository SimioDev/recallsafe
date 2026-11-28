import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/hooks/preToolUseBash.js", () => ({
  handlePreToolUseBash: vi.fn(),
}));
vi.mock("../src/hooks/sessionStart.js", () => ({
  handleSessionStart: vi.fn(),
}));
vi.mock("../src/hooks/postToolUse.js", () => ({
  recordAction: vi.fn(),
}));
vi.mock("../src/hooks/sessionEnd.js", () => ({
  finalizeSession: vi.fn(),
}));
vi.mock("../src/commands/init.js", () => ({
  runInit: vi.fn(),
}));
vi.mock("../src/commands/status.js", () => ({
  runStatus: vi.fn(),
}));
vi.mock("../src/commands/rulesEdit.js", () => ({
  runRulesEdit: vi.fn(),
}));
vi.mock("node:child_process", () => ({
  spawnSync: vi.fn(),
}));

import { spawnSync } from "node:child_process";
import { main } from "../src/cli.js";
import { handlePreToolUseBash } from "../src/hooks/preToolUseBash.js";
import { handleSessionStart } from "../src/hooks/sessionStart.js";
import { recordAction } from "../src/hooks/postToolUse.js";
import { finalizeSession } from "../src/hooks/sessionEnd.js";
import { runInit } from "../src/commands/init.js";
import { runStatus } from "../src/commands/status.js";
import { runRulesEdit } from "../src/commands/rulesEdit.js";

const packageVersion = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version as string;

describe("main", () => {
  let homeDir: string;
  let originalHome: string | undefined;
  let originalEditor: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    homeDir = mkdtempSync(join(tmpdir(), "recallsafe-cli-"));
    process.env.HOME = homeDir;
    originalEditor = process.env.EDITOR;
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    if (originalEditor === undefined) {
      delete process.env.EDITOR;
    } else {
      process.env.EDITOR = originalEditor;
    }
    rmSync(homeDir, { recursive: true, force: true });
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it("prints the package.json version for --version", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    main(["--version"]);

    expect(log).toHaveBeenCalledWith(packageVersion);
  });

  it("hook pretooluse-bash: a destructive command sets exit code 2 and writes the rule message to stderr", async () => {
    vi.mocked(handlePreToolUseBash).mockReturnValue({
      exitCode: 2,
      stderr: "kubectl write command blocked",
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = JSON.stringify({ tool_input: { command: "kubectl apply -f x.yaml" } });

    await main(["hook", "pretooluse-bash"], { readStdin: () => payload });

    expect(handlePreToolUseBash).toHaveBeenCalledWith(payload);
    expect(err).toHaveBeenCalledWith("kubectl write command blocked");
    expect(process.exitCode).toBe(2);
  });

  it("hook pretooluse-bash: a safe command sets exit code 0 and writes nothing to stderr", async () => {
    vi.mocked(handlePreToolUseBash).mockReturnValue({ exitCode: 0 });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = JSON.stringify({ tool_input: { command: "kubectl get pods" } });

    await main(["hook", "pretooluse-bash"], { readStdin: () => payload });

    expect(err).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it("hook session-start: prints handleSessionStart's return value, called with cwd from the payload", async () => {
    vi.mocked(handleSessionStart).mockResolvedValue("Recallsafe memory:\n- entry");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const payload = JSON.stringify({ cwd: "/work/payments-service", session_id: "abc123" });

    await main(["hook", "session-start"], { readStdin: () => payload });

    expect(handleSessionStart).toHaveBeenCalledWith(
      "/work/payments-service",
      join(homeDir, ".recallsafe", "memory.jsonl"),
    );
    expect(log).toHaveBeenCalledWith("Recallsafe memory:\n- entry");
  });

  it("hook session-start: falls back to process.cwd() when the payload has no cwd field", async () => {
    vi.mocked(handleSessionStart).mockResolvedValue("");
    const payload = JSON.stringify({ session_id: "abc123" });

    await main(["hook", "session-start"], { readStdin: () => payload });

    expect(handleSessionStart).toHaveBeenCalledWith(
      process.cwd(),
      join(homeDir, ".recallsafe", "memory.jsonl"),
    );
  });

  it("hook post-tool-use: calls recordAction with a session-id-keyed buffer path under getRecallSafeDir()", async () => {
    const payload = JSON.stringify({
      session_id: "sess-42",
      tool_name: "Bash",
      tool_input: { command: "kubectl get pods" },
    });

    await main(["hook", "post-tool-use"], { readStdin: () => payload });

    expect(recordAction).toHaveBeenCalledWith(
      join(homeDir, ".recallsafe", "buffers", "sess-42.log"),
      "Bash",
      "kubectl get pods",
    );
  });

  it("hook session-end: calls finalizeSession with the session's buffer path, memory path, and cwd", async () => {
    const payload = JSON.stringify({ session_id: "sess-42", cwd: "/work/payments-service" });

    await main(["hook", "session-end"], { readStdin: () => payload });

    expect(finalizeSession).toHaveBeenCalledWith(
      join(homeDir, ".recallsafe", "buffers", "sess-42.log"),
      join(homeDir, ".recallsafe", "memory.jsonl"),
      "/work/payments-service",
    );
  });

  describe("session_id path traversal (CWE-22)", () => {
    const buffersDir = () => join(homeDir, ".recallsafe", "buffers");

    it.each([
      "../../../some-file-outside-recallsafe",
      "../memory",
      "/etc/passwd",
      "..",
      "a/b",
      "a\\..\\b",
      "sess\u0000x",
    ])("keeps the buffer path inside the buffers dir for session_id %j", async (sessionId) => {
      const payload = JSON.stringify({ session_id: sessionId, cwd: "/work" });

      await main(["hook", "session-end"], { readStdin: () => payload });
      await main(["hook", "post-tool-use"], {
        readStdin: () =>
          JSON.stringify({ session_id: sessionId, tool_name: "Bash", tool_input: { command: "ls" } }),
      });

      const endPath = vi.mocked(finalizeSession).mock.calls.at(-1)?.[0] as string;
      const postPath = vi.mocked(recordAction).mock.calls.at(-1)?.[0] as string;
      for (const p of [endPath, postPath]) {
        expect(p).toBe(join(buffersDir(), "default.log"));
      }
    });

    it("falls back to default.log when session_id is absent", async () => {
      await main(["hook", "session-end"], { readStdin: () => JSON.stringify({ cwd: "/work" }) });

      expect(vi.mocked(finalizeSession).mock.calls.at(-1)?.[0]).toBe(
        join(buffersDir(), "default.log"),
      );
    });

    it("keeps a normal UUID-shaped session_id unchanged", async () => {
      const id = "3f2b8c1e-9a4d-4e6f-b1c2-7d8e9f0a1b2c";
      await main(["hook", "session-end"], {
        readStdin: () => JSON.stringify({ session_id: id, cwd: "/work" }),
      });

      expect(vi.mocked(finalizeSession).mock.calls.at(-1)?.[0]).toBe(
        join(buffersDir(), `${id}.log`),
      );
    });
  });

  it("hook session-end: fails open when finalizeSession throws (e.g. two sessions without session_id racing unlinkSync on the shared default buffer)", async () => {
    vi.mocked(finalizeSession).mockRejectedValue(new Error("ENOENT: no such file or directory"));
    const payload = JSON.stringify({ cwd: "/work/payments-service" });

    await expect(
      main(["hook", "session-end"], { readStdin: () => payload }),
    ).resolves.toBeUndefined();
  });

  it("hook session-end: when the payload has a transcript_path, sums its usage and appends a quota entry", async () => {
    const transcriptPath = join(homeDir, "fake-transcript.jsonl");
    writeFileSync(
      transcriptPath,
      [
        JSON.stringify({
          type: "assistant",
          message: { usage: { input_tokens: 2, output_tokens: 779, cache_creation_input_tokens: 41718, cache_read_input_tokens: 43267 } },
        }),
        JSON.stringify({ type: "user", message: { role: "user", content: [] } }),
      ].join("\n"),
      "utf8",
    );
    const payload = JSON.stringify({
      session_id: "sess-42",
      cwd: "/work/payments-service",
      transcript_path: transcriptPath,
    });

    await main(["hook", "session-end"], { readStdin: () => payload });

    const quotaPath = join(homeDir, ".recallsafe", "quota.jsonl");
    const entry = JSON.parse(readFileSync(quotaPath, "utf8").trim().split("\n")[0]);
    expect(entry.input_tokens).toBe(2);
    expect(entry.output_tokens).toBe(779);
    expect(entry.cache_creation_input_tokens).toBe(41718);
    expect(entry.cache_read_input_tokens).toBe(43267);
  });

  it("hook session-end: when the payload has no transcript_path, writes no quota.jsonl at all", async () => {
    const payload = JSON.stringify({ session_id: "sess-42", cwd: "/work/payments-service" });

    await main(["hook", "session-end"], { readStdin: () => payload });

    const quotaPath = join(homeDir, ".recallsafe", "quota.jsonl");
    expect(existsSync(quotaPath)).toBe(false);
  });

  it("hook session-end: fails open when quota recording fails (e.g. quota.jsonl path collides with a directory), without affecting finalizeSession", async () => {
    const quotaDir = join(homeDir, ".recallsafe", "quota.jsonl");
    mkdirSync(quotaDir, { recursive: true }); // force appendFileSync to fail: it's a directory, not a file
    const transcriptPath = join(homeDir, "fake-transcript.jsonl");
    writeFileSync(
      transcriptPath,
      JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 1 } } }),
      "utf8",
    );
    const payload = JSON.stringify({
      session_id: "sess-42",
      cwd: "/work/payments-service",
      transcript_path: transcriptPath,
    });

    await expect(
      main(["hook", "session-end"], { readStdin: () => payload }),
    ).resolves.toBeUndefined();
    expect(finalizeSession).toHaveBeenCalled();
  });

  it("hook post-tool-use: fails open when recordAction throws", async () => {
    vi.mocked(recordAction).mockImplementation(() => {
      throw new Error("ENOENT: no such file or directory");
    });
    const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls -la" } });

    await expect(
      main(["hook", "post-tool-use"], { readStdin: () => payload }),
    ).resolves.toBeUndefined();
  });

  it("init: calls runInit with the real ~/.claude/settings.json path and prints a readable confirmation", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await main(["init"]);

    expect(runInit).toHaveBeenCalledWith(join(homeDir, ".claude", "settings.json"));
    expect(log).toHaveBeenCalledOnce();
    const message = log.mock.calls[0][0] as string;
    expect(message).toContain("initialized");
    expect(message).toContain(join(homeDir, ".claude", "settings.json"));
    expect(message).toContain(join(homeDir, ".recallsafe"));
  });

  it("no arguments: prints the command menu and leaves exit code untouched (not an error)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    await main([]);

    expect(err).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    const message = log.mock.calls[0][0] as string;
    expect(message).toContain("recallsafe");
    expect(message).toContain("init");
    expect(message).toContain("status");
    expect(message).toContain("rules edit");
    expect(message).toContain("--version");
    expect(process.exitCode).toBeUndefined();
  });

  it("--help: prints the command menu and leaves exit code untouched (not an error)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    await main(["--help"]);

    expect(err).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    const message = log.mock.calls[0][0] as string;
    expect(message).toContain("init");
    expect(message).toContain("status");
    expect(process.exitCode).toBeUndefined();
  });

  it("-h: prints the command menu and leaves exit code untouched (not an error)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await main(["-h"]);

    expect(log).toHaveBeenCalledOnce();
    expect(process.exitCode).toBeUndefined();
  });

  it("command menu: contains no raw ANSI escape codes when run non-interactively (picocolors no-ops without a TTY)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await main([]);

    const message = log.mock.calls[0][0] as string;
    // eslint-disable-next-line no-control-regex
    expect(message).not.toMatch(/\x1b\[/);
  });

  it("status: prints runStatus()'s return value", async () => {
    vi.mocked(runStatus).mockReturnValue("RecallSafe status\nGuardrail rules loaded: 3");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await main(["status"]);

    expect(runStatus).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith("RecallSafe status\nGuardrail rules loaded: 3");
  });

  it("rules edit: calls runRulesEdit with EDITOR, the rules path under getRecallSafeDir(), and a real spawner wrapping spawnSync", async () => {
    process.env.EDITOR = "vim";

    await main(["rules", "edit"]);

    expect(runRulesEdit).toHaveBeenCalledWith(
      "vim",
      join(homeDir, ".recallsafe", "rules.yaml"),
      expect.any(Function),
    );

    const [, , spawner] = vi.mocked(runRulesEdit).mock.calls[0];
    spawner("vim", ["/home/user/.recallsafe/rules.yaml"]);

    expect(spawnSync).toHaveBeenCalledWith("vim", ["/home/user/.recallsafe/rules.yaml"], {
      stdio: "inherit",
    });
  });

  it("rules edit: calls runRulesEdit with undefined when EDITOR is unset", async () => {
    delete process.env.EDITOR;

    await main(["rules", "edit"]);

    expect(runRulesEdit).toHaveBeenCalledWith(
      undefined,
      join(homeDir, ".recallsafe", "rules.yaml"),
      expect.any(Function),
    );
  });

  it("prints a usage message listing all real subcommands for an unknown command", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    await main(["bogus"]);

    expect(err).toHaveBeenCalledOnce();
    const message = err.mock.calls[0][0] as string;
    expect(message).toContain("init");
    expect(message).toContain("status");
    expect(message).toContain("rules edit");
    expect(message).toContain("--version");
    // eslint-disable-next-line no-control-regex
    expect(message).not.toMatch(/\x1b\[/);
    expect(process.exitCode).toBe(1);
  });
});
