import { join } from "node:path";
import { getRecallSafeDir } from "../config/paths.js";
import { checkCommand } from "../guardrails/engine.js";
import { loadValidatedRules } from "../guardrails/rules.js";

export interface HookResult {
  exitCode: 0 | 2;
  stderr?: string;
}

export function handlePreToolUseBash(payloadJson: string): HookResult {
  try {
    const payload = JSON.parse(payloadJson) as {
      tool_input?: { command?: unknown };
    };
    const command = payload?.tool_input?.command;
    if (typeof command !== "string") {
      return { exitCode: 0 };
    }
    const rules = loadValidatedRules(join(getRecallSafeDir(), "rules.yaml"));
    const message = checkCommand(rules, command);
    if (typeof message !== "string") {
      return { exitCode: 0 };
    }
    return { exitCode: 2, stderr: message };
  } catch {
    return { exitCode: 0 };
  }
}
