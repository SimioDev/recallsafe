import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getRecallSafeDir } from "../config/paths.js";
import { loadValidatedRules } from "../guardrails/rules.js";
import type { MemoryEntry } from "../memory/store.js";
import { getQuotaPacing, getQuotaSummary } from "../quota/tracker.js";

function readMemoryEntries(path: string): MemoryEntry[] {
  if (!existsSync(path)) {
    return [];
  }

  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      try {
        return JSON.parse(line) as MemoryEntry;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is MemoryEntry => entry !== null);
}

function mostRecent(entries: MemoryEntry[]): MemoryEntry | null {
  if (entries.length === 0) {
    return null;
  }

  return entries.reduce((latest, entry) => (entry.timestamp > latest.timestamp ? entry : latest));
}

export function runStatus(): string {
  const dir = getRecallSafeDir();

  const memoryEntries = readMemoryEntries(join(dir, "memory.jsonl"));
  const latest = mostRecent(memoryEntries);

  const { todayTokens, weekTokens } = getQuotaSummary(join(dir, "quota.jsonl"));
  const pacing = getQuotaPacing(join(dir, "quota.jsonl"));
  const ruleCount = loadValidatedRules(join(dir, "rules.yaml")).length;

  const memoryLine = latest
    ? `Memory entries: ${memoryEntries.length} (most recent: ${latest.timestamp} from ${latest.cwd})`
    : `Memory entries: ${memoryEntries.length} (no entries yet)`;

  const lines = [
    "RecallSafe status",
    memoryLine,
    `Quota today (UTC): ${todayTokens} tokens`,
    `Quota this week (UTC): ${weekTokens} tokens`,
  ];

  if (pacing) {
    const ratio = pacing.dailyRateRatio.toFixed(1);
    const weekWord = pacing.weeksOfHistory === 1 ? "week" : "weeks";
    lines.push(
      `Pacing this week: ${ratio}x your usual daily rate (based on ${pacing.weeksOfHistory} prior ${weekWord} of local history)`,
    );
  }

  lines.push(`Guardrail rules loaded: ${ruleCount}`);

  return lines.join("\n");
}
