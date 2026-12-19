import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runInitOpencode } from "../../src/commands/init.js";

const CLI = resolve(__dirname, "../../dist/cli.js");

describe("opencode plugin", () => {
  let dir: string;
  let originalPath: string | undefined;
  let originalHome: string | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-opencode-"));
    originalPath = process.env.PATH;
    originalHome = process.env.HOME;
    process.env.HOME = dir;
    const shim = join(dir, "recallsafe");
    writeFileSync(shim, `#!/bin/sh\nexec node "${CLI}" "$@"\n`);
    chmodSync(shim, 0o755);
    process.env.PATH = `${dir}:${originalPath}`;
  });

  afterEach(() => {
    process.env.PATH = originalPath;
    process.env.HOME = originalHome;
    rmSync(dir, { recursive: true, force: true });
  });

  async function loadPlugin() {
    const pluginPath = join(dir, "plugins", "recallsafe.mjs");
    runInitOpencode(pluginPath, () => true);
    expect(existsSync(pluginPath)).toBe(true);
    const module = await import(pathToFileURL(pluginPath).href);
    return { module: module.default, source: readFileSync(pluginPath, "utf8") };
  }

  it("V1 hook throws with the rule message for a destructive bash command", async () => {
    const { module } = await loadPlugin();
    const hooks = await module.server();
    const before = hooks["tool.execute.before"];
    await expect(
      before({ tool: "bash", sessionID: "s", callID: "c" }, { args: { command: "terraform destroy" } }),
    ).rejects.toThrow(/terraform destroy blocked/);
  });

  it("V1 hook lets harmless commands and other tools through", async () => {
    const { module } = await loadPlugin();
    const before = (await module.server())["tool.execute.before"];
    await expect(
      before({ tool: "bash", sessionID: "s", callID: "c" }, { args: { command: "git status" } }),
    ).resolves.toBeUndefined();
    await expect(
      before({ tool: "read", sessionID: "s", callID: "c" }, { args: { filePath: "terraform destroy" } }),
    ).resolves.toBeUndefined();
  });

  it("V2 setup registers a shell create.before hook that throws on a destructive command", async () => {
    const { module } = await loadPlugin();
    let registered: ((event: { command: string }) => void) | undefined;
    await module.setup({
      shell: {
        hook: async (name: string, callback: (event: { command: string }) => void) => {
          expect(name).toBe("create.before");
          registered = callback;
        },
      },
    });
    expect(() => registered?.({ command: "rm -rf /" })).toThrow(/root-level path blocked/);
    expect(() => registered?.({ command: "ls -la" })).not.toThrow();
  });

  it("fails open when recallsafe is not installed", async () => {
    const { module } = await loadPlugin();
    process.env.PATH = "/nonexistent";
    const before = (await module.server())["tool.execute.before"];
    await expect(
      before({ tool: "bash", sessionID: "s", callID: "c" }, { args: { command: "terraform destroy" } }),
    ).resolves.toBeUndefined();
  });
});
