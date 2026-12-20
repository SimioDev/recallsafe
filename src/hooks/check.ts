import { blockMessageFor } from "./evaluate.js";

export const CHECK_FORMATS = ["plain", "claude", "cursor", "gemini"] as const;
export type CheckFormat = (typeof CHECK_FORMATS)[number];

export interface CheckResult {
  exitCode: 0 | 2;
  stdout?: string;
  stderr?: string;
}

function commandFrom(format: CheckFormat, input: string): string | null {
  if (format === "plain") {
    const command = input.trim();
    return command === "" ? null : command;
  }
  try {
    const payload = JSON.parse(input) as {
      command?: unknown;
      tool_input?: { command?: unknown };
    };
    const command = format === "cursor" ? payload?.command : payload?.tool_input?.command;
    return typeof command === "string" ? command : null;
  } catch {
    return null;
  }
}

export function handleCheck(format: CheckFormat, input: string): CheckResult {
  const command = commandFrom(format, input);
  const message = command === null ? null : blockMessageFor(command);

  if (format === "cursor") {
    return {
      exitCode: 0,
      stdout: JSON.stringify(
        message === null
          ? { continue: true, permission: "allow" }
          : { continue: true, permission: "deny", user_message: message, agent_message: message },
      ),
    };
  }
  return message === null ? { exitCode: 0 } : { exitCode: 2, stderr: message };
}
