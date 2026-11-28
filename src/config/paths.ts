import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dump as yamlDump } from "js-yaml";
import { DEFAULT_RULES } from "../guardrails/rules.js";

const RULES_FILE_HEADER =
  "# RecallSafe guardrail rules — edit freely, add comments, see README\n";

export function getRecallSafeDir(): string {
  return join(process.env.HOME ?? "", ".recallsafe");
}

export function ensureInitialized(): void {
  const dir = getRecallSafeDir();
  mkdirSync(dir, { recursive: true });

  const rulesPath = join(dir, "rules.yaml");
  if (!existsSync(rulesPath)) {
    writeFileSync(rulesPath, RULES_FILE_HEADER + yamlDump(DEFAULT_RULES), { mode: 0o600 });
  }

  for (const name of ["memory.jsonl", "quota.jsonl"]) {
    const path = join(dir, name);
    if (!existsSync(path)) {
      writeFileSync(path, "", { mode: 0o600 });
    }
  }

  for (const name of ["rules.yaml", "memory.jsonl", "quota.jsonl"]) {
    chmodSync(join(dir, name), 0o600);
  }
}
