import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import pc from "picocolors";
import { ensureInitialized } from "../config/paths.js";
import { OPENCODE_PLUGIN_SOURCE } from "../adapters/opencodePlugin.js";
import { mergeCursorHook } from "../config/cursorHooks.js";
import { mergeHookEntry } from "../config/settingsMerge.js";

const HOOK_ENTRIES: Array<{
  event: string;
  matcher: string;
  command: string;
}> = [
  {
    event: "PreToolUse",
    matcher: "Bash",
    command: "recallsafe hook pretooluse-bash",
  },
  {
    event: "SessionStart",
    matcher: "",
    command: "recallsafe hook session-start",
  },
  {
    event: "PostToolUse",
    matcher: "",
    command: "recallsafe hook post-tool-use",
  },
  {
    event: "SessionEnd",
    matcher: "",
    command: "recallsafe hook session-end",
  },
];

/**
 * Best-effort check for whether `recallsafe` will resolve on the real shell
 * PATH for a FUTURE process invocation (e.g. the one Claude Code spawns per
 * hook call) — not just within this process, which is what matters for a
 * transient `npx recallsafe init` run: npx's PATH shim only exists for the
 * duration of the npx process itself, so a `recallsafe` installed only via
 * a transient npx run resolves here but won't resolve later.
 */
export function isRecallSafeOnPath(): boolean {
  try {
    const result = spawnSync("which", ["recallsafe"], { stdio: "ignore" });
    return result.status === 0;
  } catch {
    return false;
  }
}

/**
 * If `settingsPath` is a symlink (e.g. a dotfile manager like stow/chezmoi
 * pointing ~/.claude/settings.json into a dotfiles repo), resolve it to its
 * real target and write there instead — preserving the symlink itself
 * rather than replacing it with a plain file via the atomic rename below.
 */
function resolveWriteTarget(settingsPath: string): string {
  try {
    if (lstatSync(settingsPath).isSymbolicLink()) {
      return realpathSync(settingsPath);
    }
  } catch {
    // Doesn't exist yet (or isn't a symlink) — nothing to resolve.
  }
  return settingsPath;
}

function writeJsonSafely(path: string, value: object): void {
  const writeTargetPath = resolveWriteTarget(path);
  mkdirSync(dirname(writeTargetPath), { recursive: true });
  const tmpPath = `${writeTargetPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(value, null, 2) + "\n");
  renameSync(tmpPath, writeTargetPath);
}

function warnIfNotOnPath(checkResolvable: () => boolean, what: string): void {
  if (!checkResolvable()) {
    console.warn(
      pc.yellow(
        "Warning: `recallsafe` does not appear to be resolvable on your PATH. " +
          `The ${what} just registered run \`recallsafe\` as a bare command. If that was only ` +
          "installed via a transient `npx recallsafe init`, it will NOT be found once this " +
          "process exits, and every hook will silently no-op. Install it globally first " +
          "(`npm install -g recallsafe`, or your package manager's equivalent).",
      ),
    );
  }
}

export function runInitCursor(
  hooksPath: string,
  checkResolvable: () => boolean = isRecallSafeOnPath,
): void {
  const initial: object = existsSync(hooksPath) ? JSON.parse(readFileSync(hooksPath, "utf8")) : {};
  writeJsonSafely(hooksPath, mergeCursorHook(initial));
  ensureInitialized();
  warnIfNotOnPath(checkResolvable, "hook");
}

export const GEMINI_HOOK_COMMAND = "recallsafe check --format gemini";

export function runInitGemini(
  settingsPath: string,
  checkResolvable: () => boolean = isRecallSafeOnPath,
): void {
  const initial: object = existsSync(settingsPath)
    ? JSON.parse(readFileSync(settingsPath, "utf8"))
    : {};
  writeJsonSafely(
    settingsPath,
    mergeHookEntry(initial, "BeforeTool", "run_shell_command", GEMINI_HOOK_COMMAND),
  );
  ensureInitialized();
  warnIfNotOnPath(checkResolvable, "hook");
}

export function runInitOpencode(
  pluginPath: string,
  checkResolvable: () => boolean = isRecallSafeOnPath,
): void {
  mkdirSync(dirname(pluginPath), { recursive: true });
  writeFileSync(pluginPath, OPENCODE_PLUGIN_SOURCE);
  ensureInitialized();
  warnIfNotOnPath(checkResolvable, "plugin");
}

export function runInit(
  settingsPath: string,
  checkResolvable: () => boolean = isRecallSafeOnPath,
): void {
  const initial: object = existsSync(settingsPath)
    ? JSON.parse(readFileSync(settingsPath, "utf8"))
    : {};

  const merged = HOOK_ENTRIES.reduce(
    (settings, { event, matcher, command }) =>
      mergeHookEntry(settings, event, matcher, command),
    initial,
  );

  writeJsonSafely(settingsPath, merged);

  ensureInitialized();

  warnIfNotOnPath(checkResolvable, "hooks");
}
