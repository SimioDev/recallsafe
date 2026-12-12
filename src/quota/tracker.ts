import { appendFileSync, existsSync, readFileSync } from "node:fs";

export interface QuotaEntry {
  timestamp: string;
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
}

function toNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function extractUsage(rawPayload: object): Omit<QuotaEntry, "timestamp"> {
  const payload: Record<string, unknown> =
    rawPayload !== null && typeof rawPayload === "object"
      ? (rawPayload as Record<string, unknown>)
      : {};
  const usage =
    payload.usage !== null && typeof payload.usage === "object"
      ? (payload.usage as Record<string, unknown>)
      : payload;

  return {
    input_tokens: toNumber(usage.input_tokens),
    output_tokens: toNumber(usage.output_tokens),
    cache_creation_input_tokens: toNumber(usage.cache_creation_input_tokens),
    cache_read_input_tokens: toNumber(usage.cache_read_input_tokens),
  };
}

export function recordUsage(path: string, rawPayload: object): void {
  const entry: QuotaEntry = {
    timestamp: new Date().toISOString(),
    ...extractUsage(rawPayload),
  };
  appendFileSync(path, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
}

function readEntries(path: string): QuotaEntry[] {
  if (!existsSync(path)) {
    return [];
  }

  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      try {
        return JSON.parse(line) as Partial<QuotaEntry>;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is Partial<QuotaEntry> => entry !== null)
    .map((entry) => ({
      timestamp: typeof entry.timestamp === "string" ? entry.timestamp : new Date(0).toISOString(),
      input_tokens: toNumber(entry.input_tokens),
      output_tokens: toNumber(entry.output_tokens),
      cache_creation_input_tokens: toNumber(entry.cache_creation_input_tokens),
      cache_read_input_tokens: toNumber(entry.cache_read_input_tokens),
    }));
}

function totalTokens(entry: QuotaEntry): number {
  return (
    entry.input_tokens +
    entry.output_tokens +
    entry.cache_creation_input_tokens +
    entry.cache_read_input_tokens
  );
}

function startOfUTCDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function startOfISOWeekUTC(date: Date): Date {
  const day = startOfUTCDay(date);
  const weekday = day.getUTCDay(); // 0 = Sunday, 1 = Monday, ...
  const daysSinceMonday = weekday === 0 ? 6 : weekday - 1;
  day.setUTCDate(day.getUTCDate() - daysSinceMonday);
  return day;
}

export interface QuotaPacing {
  weeksOfHistory: number;
  dailyRateRatio: number;
}

// Native Claude Code usage warnings (`/usage`, the in-session threshold alert)
// are real-time and API-backed: they know the actual plan limit. RecallSafe
// cannot and does not try to match that -- it has no access to the real
// limit, only to its own local log. What it can do instead, that a live-only
// warning structurally can't: compare this week's pace against the user's
// OWN historical average, across however many weeks of local history exist.
// Returns null rather than a fabricated baseline when there's no complete
// prior week yet, or when the historical average is zero (nothing to divide
// by) -- an honest "not enough data" beats an invented number.
export function getQuotaPacing(path: string, now: Date = new Date()): QuotaPacing | null {
  const entries = readEntries(path);
  const currentWeekStart = startOfISOWeekUTC(now).getTime();

  const weekTotals = new Map<number, number>();
  for (const entry of entries) {
    const ts = new Date(entry.timestamp).getTime();
    if (Number.isNaN(ts)) {
      continue;
    }
    const weekStart = startOfISOWeekUTC(new Date(ts)).getTime();
    weekTotals.set(weekStart, (weekTotals.get(weekStart) ?? 0) + totalTokens(entry));
  }

  const priorWeekTotals = [...weekTotals.entries()]
    .filter(([weekStart]) => weekStart < currentWeekStart)
    .map(([, tokens]) => tokens);

  if (priorWeekTotals.length === 0) {
    return null;
  }

  const historicalDailyAvg =
    priorWeekTotals.reduce((sum, tokens) => sum + tokens, 0) / (priorWeekTotals.length * 7);

  if (historicalDailyAvg <= 0) {
    return null;
  }

  const thisWeekTokens = weekTotals.get(currentWeekStart) ?? 0;
  const daysElapsed = Math.floor((now.getTime() - currentWeekStart) / (24 * 60 * 60 * 1000)) + 1;
  const thisWeekDailyRate = thisWeekTokens / daysElapsed;

  return {
    weeksOfHistory: priorWeekTotals.length,
    dailyRateRatio: thisWeekDailyRate / historicalDailyAvg,
  };
}

export function getQuotaSummary(path: string): { todayTokens: number; weekTokens: number } {
  const entries = readEntries(path);
  const now = new Date();

  const todayStart = startOfUTCDay(now).getTime();
  const todayEnd = todayStart + 24 * 60 * 60 * 1000;
  const weekStart = startOfISOWeekUTC(now).getTime();
  const weekEnd = weekStart + 7 * 24 * 60 * 60 * 1000;

  let todayTokens = 0;
  let weekTokens = 0;

  for (const entry of entries) {
    const ts = new Date(entry.timestamp).getTime();
    if (Number.isNaN(ts)) {
      continue;
    }

    const tokens = totalTokens(entry);

    if (ts >= todayStart && ts < todayEnd) {
      todayTokens += tokens;
    }
    if (ts >= weekStart && ts < weekEnd) {
      weekTokens += tokens;
    }
  }

  return { todayTokens, weekTokens };
}
