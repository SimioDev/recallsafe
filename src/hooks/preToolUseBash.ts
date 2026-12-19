import { blockMessageFor } from "./evaluate.js";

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
    const message = blockMessageFor(command);
    return message === null ? { exitCode: 0 } : { exitCode: 2, stderr: message };
  } catch {
    return { exitCode: 0 };
  }
}
