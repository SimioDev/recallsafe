import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { runInit } from "../../src/commands/init.js";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    writeFileSync: vi.fn(actual.writeFileSync),
    renameSync: vi.fn(actual.renameSync),
  };
});

describe("runInit", () => {
  let fakeHome: string;
  let originalHome: string | undefined;
  let settingsPath: string;

  beforeEach(() => {
    fakeHome = mkdtempSync(join(tmpdir(), "recallsafe-home-"));
    originalHome = process.env.HOME;
    process.env.HOME = fakeHome;
    settingsPath = join(fakeHome, "settings.json");
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    rmSync(fakeHome, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("creates settings.json with all 4 hooks when no file exists yet", () => {
    expect(existsSync(settingsPath)).toBe(false);

    runInit(settingsPath, () => true);

    expect(existsSync(settingsPath)).toBe(true);
    const parsed = JSON.parse(readFileSync(settingsPath, "utf8"));

    expect(parsed).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: "Bash",
            hooks: [
              { type: "command", command: "recallsafe hook pretooluse-bash" },
            ],
          },
        ],
        SessionStart: [
          {
            matcher: "",
            hooks: [
              { type: "command", command: "recallsafe hook session-start" },
            ],
          },
        ],
        PostToolUse: [
          {
            matcher: "",
            hooks: [
              { type: "command", command: "recallsafe hook post-tool-use" },
            ],
          },
        ],
        SessionEnd: [
          {
            matcher: "",
            hooks: [
              { type: "command", command: "recallsafe hook session-end" },
            ],
          },
        ],
      },
    });
  });

  it("also calls ensureInitialized, creating ~/.recallsafe state files", () => {
    runInit(settingsPath, () => true);

    const recallsafeDir = join(fakeHome, ".recallsafe");
    expect(existsSync(join(recallsafeDir, "rules.yaml"))).toBe(true);
    expect(existsSync(join(recallsafeDir, "memory.jsonl"))).toBe(true);
    expect(existsSync(join(recallsafeDir, "quota.jsonl"))).toBe(true);
  });

  it("preserves the user's own pre-existing PreToolUse/Bash hook and unrelated settings", () => {
    const fixture = {
      model: "opus",
      hooks: {
        PreToolUse: [
          {
            matcher: "Bash",
            hooks: [{ type: "command", command: "my-own-guard.sh" }],
          },
        ],
      },
    };
    writeFileSync(settingsPath, JSON.stringify(fixture, null, 2));

    runInit(settingsPath, () => true);

    const parsed = JSON.parse(readFileSync(settingsPath, "utf8"));

    expect(parsed.model).toBe("opus");

    const bashGroup = parsed.hooks.PreToolUse.find(
      (g: { matcher: string }) => g.matcher === "Bash",
    );
    expect(bashGroup.hooks).toEqual([
      { type: "command", command: "my-own-guard.sh" },
      { type: "command", command: "recallsafe hook pretooluse-bash" },
    ]);

    expect(parsed.hooks.SessionStart).toEqual([
      {
        matcher: "",
        hooks: [
          { type: "command", command: "recallsafe hook session-start" },
        ],
      },
    ]);
    expect(parsed.hooks.PostToolUse).toEqual([
      {
        matcher: "",
        hooks: [
          { type: "command", command: "recallsafe hook post-tool-use" },
        ],
      },
    ]);
    expect(parsed.hooks.SessionEnd).toEqual([
      {
        matcher: "",
        hooks: [{ type: "command", command: "recallsafe hook session-end" }],
      },
    ]);
  });

  it("is idempotent — running runInit twice does not duplicate any entry", () => {
    runInit(settingsPath, () => true);
    const firstRun = readFileSync(settingsPath, "utf8");

    runInit(settingsPath, () => true);
    const secondRun = readFileSync(settingsPath, "utf8");

    expect(JSON.parse(secondRun)).toEqual(JSON.parse(firstRun));
  });

  it("is idempotent even when the user already had their own hook before the first run", () => {
    const fixture = {
      hooks: {
        PreToolUse: [
          {
            matcher: "Bash",
            hooks: [{ type: "command", command: "my-own-guard.sh" }],
          },
        ],
      },
    };
    writeFileSync(settingsPath, JSON.stringify(fixture, null, 2));

    runInit(settingsPath, () => true);
    const firstRun = JSON.parse(readFileSync(settingsPath, "utf8"));

    runInit(settingsPath, () => true);
    const secondRun = JSON.parse(readFileSync(settingsPath, "utf8"));

    expect(secondRun).toEqual(firstRun);

    const bashGroup = secondRun.hooks.PreToolUse.find(
      (g: { matcher: string }) => g.matcher === "Bash",
    );
    expect(bashGroup.hooks).toEqual([
      { type: "command", command: "my-own-guard.sh" },
      { type: "command", command: "recallsafe hook pretooluse-bash" },
    ]);
  });

  it("writes via a temp file + rename, and leaves no .tmp file behind with correct final content", () => {
    const writeSpy = writeFileSync as unknown as Mock;
    const renameSpy = renameSync as unknown as Mock;
    writeSpy.mockClear();
    renameSpy.mockClear();

    runInit(settingsPath, () => true);

    const tmpPath = `${settingsPath}.tmp`;

    expect(writeSpy).toHaveBeenCalledWith(
      tmpPath,
      expect.stringContaining("recallsafe hook pretooluse-bash"),
    );
    expect(renameSpy).toHaveBeenCalledWith(tmpPath, settingsPath);

    const writeOrder = writeSpy.mock.invocationCallOrder[0];
    const renameOrder = renameSpy.mock.invocationCallOrder[0];
    expect(writeOrder).toBeLessThan(renameOrder);

    expect(existsSync(tmpPath)).toBe(false);
    expect(existsSync(settingsPath)).toBe(true);

    const parsed = JSON.parse(readFileSync(settingsPath, "utf8"));
    expect(parsed.hooks.PreToolUse).toEqual([
      {
        matcher: "Bash",
        hooks: [
          { type: "command", command: "recallsafe hook pretooluse-bash" },
        ],
      },
    ]);
  });

  describe("PATH resolvability warning (C1)", () => {
    it("warns when the injected checkResolvable reports recallsafe is not on PATH", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      runInit(settingsPath, () => false);

      expect(warn).toHaveBeenCalledOnce();
      const message = warn.mock.calls[0][0] as string;
      expect(message).toMatch(/not appear to be resolvable on your PATH/i);
      expect(message).toMatch(/npm install -g recallsafe/i);
    });

    it("does not warn when the injected checkResolvable reports recallsafe is on PATH", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      runInit(settingsPath, () => true);

      expect(warn).not.toHaveBeenCalled();
    });

    it("still completes the settings merge even when the PATH check fails", () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});

      runInit(settingsPath, () => false);

      const parsed = JSON.parse(readFileSync(settingsPath, "utf8"));
      expect(parsed.hooks.PreToolUse).toBeDefined();
    });
  });

  describe("fresh machine with no destination directory yet (I1)", () => {
    it("creates ~/.claude/ (or any missing parent dir) before writing settings.json", () => {
      const nestedSettingsPath = join(fakeHome, ".claude", "settings.json");
      expect(existsSync(dirname(nestedSettingsPath))).toBe(false);

      expect(() => runInit(nestedSettingsPath, () => true)).not.toThrow();

      expect(existsSync(nestedSettingsPath)).toBe(true);
      const parsed = JSON.parse(readFileSync(nestedSettingsPath, "utf8"));
      expect(parsed.hooks.PreToolUse).toEqual([
        {
          matcher: "Bash",
          hooks: [
            { type: "command", command: "recallsafe hook pretooluse-bash" },
          ],
        },
      ]);
    });
  });

  describe("symlinked settings.json (I6)", () => {
    it("preserves the symlink and writes the merged content to its real target, not over the symlink", () => {
      const realTargetDir = mkdtempSync(join(tmpdir(), "recallsafe-dotfiles-"));
      const realTargetPath = join(realTargetDir, "real-settings.json");
      writeFileSync(realTargetPath, JSON.stringify({ model: "opus" }, null, 2));
      symlinkSync(realTargetPath, settingsPath);

      try {
        runInit(settingsPath, () => true);

        expect(lstatSync(settingsPath).isSymbolicLink()).toBe(true);
        expect(realpathSync(settingsPath)).toBe(realpathSync(realTargetPath));

        const parsed = JSON.parse(readFileSync(realTargetPath, "utf8"));
        expect(parsed.model).toBe("opus");
        expect(parsed.hooks.PreToolUse).toEqual([
          {
            matcher: "Bash",
            hooks: [
              { type: "command", command: "recallsafe hook pretooluse-bash" },
            ],
          },
        ]);

        expect(existsSync(`${realTargetPath}.tmp`)).toBe(false);
      } finally {
        rmSync(realTargetDir, { recursive: true, force: true });
      }
    });
  });
});
