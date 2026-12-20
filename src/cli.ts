#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pc from "picocolors";
import { getRecallSafeDir } from "./config/paths.js";
import { runInit, runInitCursor, runInitGemini, runInitOpencode } from "./commands/init.js";
import { runStatus } from "./commands/status.js";
import { runRulesEdit } from "./commands/rulesEdit.js";
import { CHECK_FORMATS, handleCheck, type CheckFormat } from "./hooks/check.js";
import { handlePreToolUseBash } from "./hooks/preToolUseBash.js";
import { runMcpServer } from "./mcp/server.js";
import { recordAction } from "./hooks/postToolUse.js";
import { handleSessionStart } from "./hooks/sessionStart.js";
import { finalizeSession } from "./hooks/sessionEnd.js";
import { recordUsage } from "./quota/tracker.js";
import { sumTranscriptUsage } from "./quota/transcript.js";

function realSpawner(cmd: string, args: string[]): void {
  spawnSync(cmd, args, { stdio: "inherit" });
}

function readVersion(): string {
  const packageJson = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  return packageJson.version as string;
}

export type StdinReader = () => string;

const defaultReadStdin: StdinReader = () => readFileSync(0, "utf8");

export interface CliDeps {
  readStdin?: StdinReader;
}

interface HookPayload {
  cwd?: unknown;
  session_id?: unknown;
  transcript_path?: unknown;
  tool_name?: unknown;
  tool_input?: {
    command?: unknown;
    file_path?: unknown;
    pattern?: unknown;
    path?: unknown;
    prompt?: unknown;
  };
}

function parsePayload(payloadJson: string): HookPayload {
  try {
    return JSON.parse(payloadJson) as HookPayload;
  } catch {
    return {};
  }
}

function cwdFrom(payload: HookPayload): string {
  return typeof payload.cwd === "string" ? payload.cwd : process.cwd();
}

function transcriptPathFrom(payload: HookPayload): string | undefined {
  return typeof payload.transcript_path === "string" && payload.transcript_path.length > 0
    ? payload.transcript_path
    : undefined;
}

const SAFE_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

function bufferPathFor(payload: HookPayload): string {
  const sessionId =
    typeof payload.session_id === "string" && SAFE_SESSION_ID.test(payload.session_id)
      ? payload.session_id
      : "default";
  const buffersDir = join(getRecallSafeDir(), "buffers");
  mkdirSync(buffersDir, { recursive: true });
  return join(buffersDir, `${sessionId}.log`);
}

function detailFor(payload: HookPayload): string {
  const toolInput = payload.tool_input ?? {};
  const detail =
    toolInput.command ??
    toolInput.file_path ??
    toolInput.pattern ??
    toolInput.path ??
    toolInput.prompt ??
    "";
  return typeof detail === "string" ? detail : "";
}

function flagValue(argv: string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] : undefined;
}

function helpText(): string {
  return [
    `${pc.bold("recallsafe")}: Bash guardrails, persistent memory, and quota tracking for Claude Code.`,
    "",
    "Commands:",
    "  init         Install RecallSafe hooks into ~/.claude/settings.json",
    "  init --agent cursor   Install the guardrail hook into ~/.cursor/hooks.json",
    "  init --agent opencode Install the guardrail plugin into ~/.config/opencode/plugins/",
    "  init --agent gemini   Install the guardrail hook into ~/.gemini/settings.json",
    "  mcp          Run the memory MCP server over stdio (for any MCP-capable agent)",
    "  check        Check one command (stdin) against the rules. --format plain|claude|cursor|gemini",
    "  status       Show memory, quota, and guardrail rule status",
    "  rules edit   Open ~/.recallsafe/rules.yaml in $EDITOR",
    "  --version    Print the installed version",
    "  --help       Show this help message",
    "",
    "  hook <name>  (internal, invoked by Claude Code itself, not run by hand)",
  ].join("\n");
}

export async function main(argv: string[], deps: CliDeps = {}): Promise<void> {
  const readStdin = deps.readStdin ?? defaultReadStdin;
  const [command, sub] = argv;

  if (argv.length === 0 || command === "--help" || command === "-h") {
    console.log(helpText());
    return;
  }

  if (command === "--version") {
    console.log(readVersion());
    return;
  }

  if (command === "mcp") {
    mkdirSync(getRecallSafeDir(), { recursive: true });
    runMcpServer({
      memoryPath: join(getRecallSafeDir(), "memory.jsonl"),
      defaultCwd: process.cwd(),
      version: readVersion(),
    });
    return;
  }

  if (command === "check") {
    const format = (flagValue(argv, "--format") ?? "plain") as CheckFormat;
    if (!CHECK_FORMATS.includes(format)) {
      console.error(`Unknown --format "${format}". Use one of: ${CHECK_FORMATS.join(", ")}.`);
      process.exitCode = 1;
      return;
    }
    const result = handleCheck(format, readStdin());
    if (result.stdout) {
      console.log(result.stdout);
    }
    if (result.stderr) {
      console.error(result.stderr);
    }
    process.exitCode = result.exitCode;
    return;
  }

  if (command === "init" && flagValue(argv, "--agent") === "cursor") {
    const hooksPath = join(process.env.HOME ?? "", ".cursor", "hooks.json");
    runInitCursor(hooksPath);
    console.log(
      `${pc.green("RecallSafe guardrails registered for Cursor.")} Hook merged into ${hooksPath}.\n\n` +
        `Next: restart Cursor, then ask the agent to run ${pc.bold("terraform destroy")} ` +
        `(harmless even if terraform isn't installed). Memory and quota tracking are ` +
        `Claude Code only for now.`,
    );
    return;
  }

  if (command === "init" && flagValue(argv, "--agent") === "gemini") {
    const settingsPath = join(process.env.HOME ?? "", ".gemini", "settings.json");
    runInitGemini(settingsPath);
    console.log(
      `${pc.green("RecallSafe guardrails registered for Gemini CLI.")} Hook merged into ${settingsPath}.\n\n` +
        `Next: restart Gemini CLI, then ask the agent to run ${pc.bold("terraform destroy")} ` +
        `(harmless even if terraform isn't installed). Memory and quota tracking are ` +
        `Claude Code only for now.`,
    );
    return;
  }

  if (command === "init" && flagValue(argv, "--agent") === "opencode") {
    const configHome = process.env.XDG_CONFIG_HOME || join(process.env.HOME ?? "", ".config");
    const pluginPath = join(configHome, "opencode", "plugins", "recallsafe.ts");
    runInitOpencode(pluginPath);
    console.log(
      `${pc.green("RecallSafe guardrails registered for opencode.")} Plugin written to ${pluginPath}.\n\n` +
        `Next: restart opencode, then ask the agent to run ${pc.bold("terraform destroy")} ` +
        `(harmless even if terraform isn't installed). Memory and quota tracking are ` +
        `Claude Code only for now.`,
    );
    return;
  }

  if (command === "init") {
    const settingsPath = join(process.env.HOME ?? "", ".claude", "settings.json");
    runInit(settingsPath);
    console.log(
      `${pc.green("RecallSafe initialized.")} Hooks merged into ${settingsPath}, ` +
        `memory and guardrails ready under ${getRecallSafeDir()}.\n\n` +
        `Next: start a new Claude Code session (hooks only apply to sessions ` +
        `started after this). Then try it: ask Claude Code to run ` +
        `${pc.bold("terraform destroy")} (harmless even if terraform isn't installed) ` +
        `and it should refuse and print the matching rule. ` +
        `Run ${pc.bold("recallsafe status")} anytime to see rule count, memory, and quota.`,
    );
    return;
  }

  if (command === "status") {
    console.log(runStatus());
    return;
  }

  if (command === "rules" && sub === "edit") {
    const rulesPath = join(getRecallSafeDir(), "rules.yaml");
    runRulesEdit(process.env.EDITOR, rulesPath, realSpawner);
    return;
  }

  if (command === "hook") {
    if (sub === "pretooluse-bash") {
      const payloadJson = readStdin();
      const result = handlePreToolUseBash(payloadJson);
      if (result.stderr) {
        console.error(pc.red(result.stderr));
      }
      process.exitCode = result.exitCode;
      return;
    }

    if (sub === "session-start") {
      const payloadJson = readStdin();
      const payload = parsePayload(payloadJson);
      const memoryPath = join(getRecallSafeDir(), "memory.jsonl");
      const output = await handleSessionStart(cwdFrom(payload), memoryPath);
      if (output) {
        console.log(output);
      }
      return;
    }

    if (sub === "post-tool-use") {
      const payloadJson = readStdin();
      const payload = parsePayload(payloadJson);
      const toolName = typeof payload.tool_name === "string" ? payload.tool_name : "";
      try {
        recordAction(bufferPathFor(payload), toolName, detailFor(payload));
      } catch {}
      return;
    }

    if (sub === "session-end") {
      const payloadJson = readStdin();
      const payload = parsePayload(payloadJson);

      // Quota recording (sumTranscriptUsage + a JSONL append) is a
      // millisecond-scale operation; memory finalization embeds text and
      // can take ~2s. They're independent and each fails open on its own,
      // so the cheap one runs first: if Claude Code's hook timeout cuts
      // this process off mid-way, the quota write already landed instead
      // of being starved by the slower operation ahead of it.
      const transcriptPath = transcriptPathFrom(payload);
      if (transcriptPath) {
        try {
          mkdirSync(getRecallSafeDir(), { recursive: true });
          const quotaPath = join(getRecallSafeDir(), "quota.jsonl");
          recordUsage(quotaPath, { usage: sumTranscriptUsage(transcriptPath) });
        } catch {}
      }

      const memoryPath = join(getRecallSafeDir(), "memory.jsonl");
      try {
        await finalizeSession(bufferPathFor(payload), memoryPath, cwdFrom(payload));
      } catch {}
      return;
    }
  }

  console.error(`${pc.red(`Unknown command: ${argv.join(" ")}`)}\n\n${helpText()}`);
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : undefined;
if (invokedPath === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(pc.red(`recallsafe: ${message}`));
    process.exitCode = 1;
  });
}
