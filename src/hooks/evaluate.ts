import { join } from "node:path";
import { getRecallSafeDir } from "../config/paths.js";
import { checkCommand } from "../guardrails/engine.js";
import { loadValidatedRules } from "../guardrails/rules.js";

export function blockMessageFor(command: string): string | null {
  try {
    const rules = loadValidatedRules(join(getRecallSafeDir(), "rules.yaml"));
    const message = checkCommand(rules, command);
    return typeof message === "string" ? message : null;
  } catch {
    return null;
  }
}
