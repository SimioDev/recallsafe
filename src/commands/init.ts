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

  const writeTargetPath = resolveWriteTarget(settingsPath);
  // ~/.claude/ may not exist yet on a machine that's never run Claude Code.
  mkdirSync(dirname(writeTargetPath), { recursive: true });

  const tmpPath = `${writeTargetPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(merged, null, 2) + "\n");
  renameSync(tmpPath, writeTargetPath);

  ensureInitialized();

  if (!checkResolvable()) {
    console.warn(
      pc.yellow(
        "Warning: `recallsafe` does not appear to be resolvable on your PATH. " +
          "The hooks just registered into settings.json run `recallsafe hook ...` as a " +
          "bare command — if that was only installed via a transient `npx recallsafe init`, " +
          "it will NOT be found once this process exits, and every hook will silently no-op. " +
          "Install it globally first (`npm install -g recallsafe`, or your package manager's " +
          "equivalent) so future invocations can find it.",
      ),
    );
  }
}
