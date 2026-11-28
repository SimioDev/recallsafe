import { existsSync, readFileSync } from "node:fs";

export interface TranscriptUsageTotals {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
}

function toNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

interface ParsedLineUsage {
  dedupeKey: string;
  usage: Partial<TranscriptUsageTotals>;
}

function usageFromLine(line: string): ParsedLineUsage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object") {
    return null;
  }

  const entry = parsed as Record<string, unknown>;
  const message =
    entry.message !== null && typeof entry.message === "object"
      ? (entry.message as Record<string, unknown>)
      : null;
  if (message === null) {
    return null;
  }

  const usage =
    message.usage !== null && typeof message.usage === "object"
      ? (message.usage as Record<string, unknown>)
      : null;
  if (usage === null) {
    return null;
  }

  // Claude Code writes multiple transcript lines per single assistant turn
  // (one for a thinking block, one for text, one per tool_use block), and
  // every one of those lines carries the SAME usage object (the turn's
  // cumulative total, not an incremental delta). message.id is the real
  // Anthropic message id and is identical across all of those lines for one
  // turn (verified against a real transcript under ~/.claude/projects/), so
  // it's used as the dedup key: only the first line seen for a given
  // message.id contributes to the sum. A line that carries a usage object
  // but no message.id (an unexpected/older shape) falls back to the raw
  // line text as its key, so it still counts instead of being silently
  // dropped — it just isn't deduped against anything else.
  const messageId = typeof message.id === "string" && message.id.length > 0 ? message.id : line;

  return {
    dedupeKey: messageId,
    usage: {
      input_tokens: toNumber(usage.input_tokens),
      output_tokens: toNumber(usage.output_tokens),
      cache_creation_input_tokens: toNumber(usage.cache_creation_input_tokens),
      cache_read_input_tokens: toNumber(usage.cache_read_input_tokens),
    },
  };
}

/**
 * Sums the 4 token-usage fields across every assistant-turn line in a Claude
 * Code session transcript (JSONL, one JSON object per line, usage nested at
 * `line.message.usage`), deduped by `message.id` so a turn that spans
 * several transcript lines (thinking block, text block, one line per
 * tool_use block — all carrying the SAME cumulative usage object) is only
 * counted once. Best-effort: a missing file, an empty file, invalid JSON on
 * a line, or any line that doesn't carry a usage object in the expected
 * shape all degrade to contributing zero for that line rather than
 * aborting the sum or throwing.
 *
 * The transcript's internal line format is not a stable public API of
 * Claude Code and can change between versions; this function tolerates
 * unrecognized shapes rather than asserting them.
 *
 * Known open risk (not handled here): if a session is resumed via
 * `--resume`, this function re-reads and re-sums the ENTIRE transcript file
 * from the start on every `SessionEnd`. If Claude Code fires `SessionEnd`
 * more than once for the same resumed transcript, each firing re-records
 * the full cumulative total as a brand-new `quota.jsonl` entry, which would
 * inflate `recallsafe status`'s today/week totals. This is a session-level
 * accounting question (deduping across *separate quota.jsonl entries*, not
 * within one call) and is out of scope for this fix — see the caveat in
 * README.md.
 */
export function sumTranscriptUsage(transcriptPath: string): TranscriptUsageTotals {
  const totals: TranscriptUsageTotals = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };

  if (!existsSync(transcriptPath)) {
    return totals;
  }

  let content: string;
  try {
    content = readFileSync(transcriptPath, "utf8");
  } catch {
    return totals;
  }

  const lines = content.split("\n").filter((line) => line.trim().length > 0);
  const seenKeys = new Set<string>();

  for (const line of lines) {
    const parsed = usageFromLine(line);
    if (parsed === null) {
      continue;
    }
    // Multiple lines share the same turn's usage object (thinking/text/
    // tool_use blocks all carry the same cumulative total) — count each
    // turn once, not once per line.
    if (seenKeys.has(parsed.dedupeKey)) {
      continue;
    }
    seenKeys.add(parsed.dedupeKey);

    const { usage } = parsed;
    totals.input_tokens += toNumber(usage.input_tokens);
    totals.output_tokens += toNumber(usage.output_tokens);
    totals.cache_creation_input_tokens += toNumber(usage.cache_creation_input_tokens);
    totals.cache_read_input_tokens += toNumber(usage.cache_read_input_tokens);
  }

  return totals;
}
